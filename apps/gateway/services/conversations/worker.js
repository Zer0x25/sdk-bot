const { parentPort, workerData, isMainThread } = require('node:worker_threads');
if (isMainThread) throw new Error('Archive SQL requires a worker.');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID, createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { assertValid } = require('@sdk-bot/contracts');
const { retentionCutoff } = require('./eventRetention');
const { normalizeSearchQuery } = require('./searchQuery');
const schema = require('./schema');
const MAX_ATTACHMENT_BYTES = 16 * 1024 * 1024;
const ATTACHMENT_RETENTION_MS = 90 * 86400000;
const OUTBOUND_RESULT_RETENTION_MS = 90 * 86400000;
const OUTBOUND_IDEMPOTENCY_RETENTION_MS = 180 * 86400000;
const OUTBOUND_INTENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RESUME_METADATA_RETENTION_MS = 24 * 60 * 60 * 1000;
const RESUME_METADATA_CLEANUP_INTERVAL_MS = 60 * 1000;
let db;
let resumeMetadataSweepTimer;
const READ_ONLY_METHODS = new Set(['snapshot','telegramCursor','pendingLegacyDispatches','controlState','controlAuthority','controlImportStatus','controlImportEntries',
    'pendingTelegramAdminInbox','telegramAdminInboxStatus',
    'controlPolicy','controlOperation','pendingControlOperations','controlTargets','controlByIdentity',
    'pendingResumeMessages','shouldProcessArchivedInbound',
    'outboundIntent','outboundIntents','outboundIntentMatchesPayload',
    'conversation','conversations','conversationRows','conversationView','conversationAddress','countConversationsByProfile','accounts','messages','messagePage','searchMessages','messageByProviderId','aiContext',
    'events','eventsPage','diagnostics','recoveryCheckpoint','summary','attachmentTarget','attachment','attachmentRegistry','pendingAttachmentDeletions',
    'assistantToolInvocation','assistantToolInvocations','pauseMaintenance','close']);
function fail(code) { throw Object.assign(new Error(code), { code }); }
function one(sql, ...params) { return db.prepare(sql).get(...params); }
function run(sql, ...params) { return db.prepare(sql).run(...params); }
function all(sql, ...params) { return db.prepare(sql).all(...params); }
function resumeNames(metadata) {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
    const names = {};
    for (const key of ['pushName','savedName']) {
        const value = metadata[key];
        if (typeof value === 'string' && value.length > 0 && value.length <= 256 && value.isWellFormed()) names[key] = value;
    }
    return names;
}
function resumeMetadataFromRoute(payload) {
    try {
        const names = resumeNames(JSON.parse(payload)?.metadata);
        return Object.keys(names).length ? JSON.stringify(names) : null;
    } catch { return null; }
}
function parseResumeMetadata(value) {
    if (typeof value !== 'string') return {};
    try { return resumeNames(JSON.parse(value)); } catch { return {}; }
}
function expireResumeMetadata(now = Date.now()) {
    const cutoff = new Date(now - RESUME_METADATA_RETENTION_MS).toISOString();
    return run(`UPDATE legacy_dispatch SET resume_metadata=NULL WHERE resume_metadata IS NOT NULL
        AND message_id IN (SELECT id FROM messages WHERE ingested_at < ?)`, cutoff).changes;
}
function pauseMaintenance() {
    const wasRunning = resumeMetadataSweepTimer !== undefined && resumeMetadataSweepTimer !== null;
    if (wasRunning) clearInterval(resumeMetadataSweepTimer);
    resumeMetadataSweepTimer = null;
    return wasRunning;
}
function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
}
function snapshot() {
    const row = one('SELECT epoch,seq FROM archive_meta WHERE id=1');
    return { dataEpoch: row.epoch, seq: row.seq };
}
function searchBodySql(alias) {
    return `substr(trim(COALESCE(json_extract(${alias}.payload,'$.content.text'),'') || ' ' ||
        COALESCE(json_extract(${alias}.payload,'$.content.caption'),'') || ' ' ||
        COALESCE(json_extract(${alias}.payload,'$.content.transcript'),'')),1,16384)`;
}
function searchableMessageSql(alias) {
    return `json_extract(${alias}.payload,'$.deletedAt') IS NULL AND
        json_extract(${alias}.payload,'$.content.type')!='oversized' AND length(${searchBodySql(alias)})>0`;
}
function recoveryCheckpoint() {
    const digest = createHash('sha256');
    const attachmentDigest = createHash('sha256');
    const searchDigest = createHash('sha256');
    const assistantToolDigest = createHash('sha256');
    const telegramAdminInboxDigest = createHash('sha256');
    const resumeMetadataDigest = createHash('sha256');
    const controlOperationDigest = createHash('sha256');
    const controlImportLedgerDigest = createHash('sha256');
    const readCursorDigest = createHash('sha256');
    const quarantineDigest = createHash('sha256');
    const schemaVersion = one('PRAGMA user_version').user_version;
    let outboundIntentCount = 0;
    let unresolvedOutboundCount = 0;
    let attachmentCount = 0;
    let searchIndexCount = 0;
    let searchIndexMismatchCount = 0;
    let assistantToolInvocationCount = 0;
    let telegramAdminInboxCount = 0;
    let resumeMetadataCount = 0;
    let controlOperationCount = 0;
    let controlImportLedgerCount = 0;
    let readCursorCount = 0;
    let quarantineCount = 0;
    // Schema v6 predates the durable outbox; keep it readable so the gate can
    // report the schema mismatch instead of failing before comparing metadata.
    if (schemaVersion >= 7) {
        for (const row of db.prepare('SELECT * FROM outbound_intents ORDER BY idempotency_key').iterate()) {
            digest.update(stable(row)).update('\n');
            outboundIntentCount += 1;
        }
        unresolvedOutboundCount = one("SELECT COUNT(*) n FROM outbound_intents WHERE state IN ('intent','sending','delivery_unknown')").n;
    }
    if (schemaVersion >= 12) {
        for (const row of db.prepare('SELECT id,message_id,file_name,content_type,size,sha256,captured_at,expires_at,state FROM attachments ORDER BY id').iterate()) {
            attachmentDigest.update(stable(row)).update('\n');
            attachmentCount += 1;
        }
    }
    if (schemaVersion >= 13) {
        if (!one("SELECT name FROM sqlite_master WHERE type='table' AND name='message_search'")) fail('SEARCH_INDEX_MISSING');
        for (const row of db.prepare('SELECT rowid,message_id,conversation_id,body FROM message_search ORDER BY rowid').iterate()) {
            searchDigest.update(stable(row)).update('\n');
            searchIndexCount += 1;
        }
        const body = searchBodySql('m');
        const eligible = searchableMessageSql('m');
        searchIndexMismatchCount = one(`WITH expected AS (
                SELECT m.rowid,m.id AS message_id,m.conversation_id,${body} AS body
                FROM messages m WHERE ${eligible}
            ), mismatches AS (
                SELECT e.rowid FROM expected e LEFT JOIN message_search s ON s.rowid=e.rowid
                WHERE s.rowid IS NULL OR s.message_id IS NOT e.message_id
                    OR s.conversation_id IS NOT e.conversation_id OR s.body IS NOT e.body
                UNION ALL
                SELECT s.rowid FROM message_search s LEFT JOIN expected e ON e.rowid=s.rowid WHERE e.rowid IS NULL
            ) SELECT COUNT(*) n FROM mismatches`).n;
    }
    if (schemaVersion >= 14) {
        for (const row of db.prepare(`SELECT invocation_key,request_fingerprint,result_fingerprint,actor_id,
            conversation_id,tool_name,effect,status,attempt_count,created_at,updated_at
            FROM assistant_tool_invocations ORDER BY invocation_key`).iterate()) {
            assistantToolDigest.update(stable(row)).update('\n');
            assistantToolInvocationCount += 1;
        }
    }
    if (schemaVersion >= 15) {
        for (const row of db.prepare(`SELECT account_id,update_id,payload,payload_sha256,status,attempt_count,
            result_code,received_at,updated_at,completed_at FROM telegram_admin_inbox
            ORDER BY account_id,length(update_id),update_id`).iterate()) {
            telegramAdminInboxDigest.update(stable(row)).update('\n');
            telegramAdminInboxCount += 1;
        }
    }
    if (schemaVersion >= 16) {
        for (const row of db.prepare(`SELECT message_id,resume_metadata FROM legacy_dispatch
            WHERE resume_metadata IS NOT NULL ORDER BY message_id`).iterate()) {
            resumeMetadataDigest.update(stable(row)).update('\n');
            resumeMetadataCount += 1;
        }
    }
    if (schemaVersion >= 4) {
        for (const row of db.prepare(`SELECT actor_id,conversation_id,through_inbound_seq,updated_at
            FROM read_cursors ORDER BY actor_id,conversation_id`).iterate()) {
            readCursorDigest.update(stable(row)).update('\n');
            readCursorCount += 1;
        }
    }
    if (schemaVersion >= 5) {
        for (const row of db.prepare(`SELECT id,reason,conversation_id,other_conversation_id,created_at
            FROM quarantine ORDER BY id`).iterate()) {
            quarantineDigest.update(stable(row)).update('\n');
            quarantineCount += 1;
        }
    }
    if (schemaVersion >= 6) {
        const importLedgerTables = [
            ['control_import_migrations', 'migration_id'],
            ['control_import_runs', 'id'],
            ['control_import_entries', 'run_id,source_key'],
            ['control_import_snapshots', 'migration_id,conversation_id'],
            ['control_policy_snapshots', 'migration_id']
        ];
        for (const [table, order] of importLedgerTables) {
            for (const row of db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).iterate()) {
                controlImportLedgerDigest.update(table).update('\0').update(stable(row)).update('\n');
                controlImportLedgerCount += 1;
            }
        }
    }
    if (schemaVersion >= 7) {
        for (const row of db.prepare('SELECT * FROM control_operations ORDER BY id').iterate()) {
            controlOperationDigest.update(stable(row)).update('\n');
            controlOperationCount += 1;
        }
    }
    return { ...snapshot(), schemaVersion,
        controlAuthority: controlAuthority(), outboundIntentCount, outboundIntentSha256: digest.digest('hex'),
        unresolvedOutboundCount, attachmentCount, attachmentSha256: attachmentDigest.digest('hex'),
        searchIndexCount, searchIndexSha256: searchDigest.digest('hex'), searchIndexMismatchCount,
        assistantToolInvocationCount, assistantToolInvocationSha256: assistantToolDigest.digest('hex'),
        telegramAdminInboxCount, telegramAdminInboxSha256: telegramAdminInboxDigest.digest('hex'),
        resumeMetadataCount, resumeMetadataSha256: resumeMetadataDigest.digest('hex'),
        controlOperationCount, controlOperationSha256: controlOperationDigest.digest('hex'),
        controlImportLedgerCount, controlImportLedgerSha256: controlImportLedgerDigest.digest('hex'),
        readCursorCount, readCursorSha256: readCursorDigest.digest('hex'),
        quarantineCount, quarantineSha256: quarantineDigest.digest('hex'),
        integrity: one('PRAGMA integrity_check').integrity_check,
        foreignKeys: all('PRAGMA foreign_key_check').length };
}
function initialize() {
    const requested = path.resolve(workerData.path);
    if (workerData.readOnly) {
        if (!fs.existsSync(requested)) fail('ARCHIVE_NOT_FOUND');
        const parent = fs.realpathSync(path.dirname(requested));
        const file = path.join(parent, path.basename(requested));
        for (const candidate of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`]) {
            if (fs.existsSync(candidate) && fs.lstatSync(candidate).isSymbolicLink()) fail('UNSAFE_PATH');
        }
        if (fs.existsSync(`${file}-wal`) || fs.existsSync(`${file}-shm`) || fs.existsSync(`${file}-journal`)) {
            fail('ARCHIVE_NOT_QUIESCENT');
        }
        // immutable=1 reads only the closed main database and does not create
        // WAL/SHM companions. Refuse sidecars above rather than risk missing
        // committed WAL records or touching another process's snapshot.
        db = new DatabaseSync(`${pathToFileURL(file).href}?immutable=1`, { readOnly: true });
        const schemaVersion = one('PRAGMA user_version').user_version;
        if (![6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17].includes(schemaVersion)) fail('SCHEMA_VERSION_REQUIRED');
        if (one("SELECT migration_id FROM control_import_migrations WHERE status IN ('cutover_applying','rolling_back') LIMIT 1")) {
            fail('CONTROL_CUTOVER_RECOVERY_REQUIRED');
        }
        if (one('PRAGMA integrity_check').integrity_check !== 'ok' || all('PRAGMA foreign_key_check').length) fail('ARCHIVE_CORRUPT');
        return { ...snapshot(), schemaVersion, journalMode: one('PRAGMA journal_mode').journal_mode,
            synchronous: one('PRAGMA synchronous').synchronous, threadId: require('node:worker_threads').threadId,
            readOnly: true };
    }
    fs.mkdirSync(path.dirname(requested), { recursive: true, mode: 0o700 });
    const file = path.join(fs.realpathSync(path.dirname(requested)), path.basename(requested));
    for (const candidate of [file, `${file}-wal`, `${file}-shm`]) {
        if (fs.existsSync(candidate) && fs.lstatSync(candidate).isSymbolicLink()) fail('UNSAFE_PATH');
    }
    db = new DatabaseSync(file);
    fs.chmodSync(file, 0o600);
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000; PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    // SQLite owns the OS lock for the full connection lifetime; crash releases it.
    db.exec('BEGIN IMMEDIATE; COMMIT;');
    const version = one('PRAGMA user_version').user_version;
    if (version > 17) fail('SCHEMA_TOO_NEW');
    if (version === 0) transaction(() => {
        db.exec(schema);
        run('INSERT INTO archive_meta VALUES(1,?,?)', randomUUID(), '0');
    });
    if (one('PRAGMA user_version').user_version === 1) transaction(() => {
        db.exec(`CREATE TABLE telegram_cursors (
            account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
            last_update_id TEXT CHECK(last_update_id IS NULL OR last_update_id='0' OR
                (length(last_update_id)<=20 AND last_update_id NOT GLOB '*[^0-9]*' AND substr(last_update_id,1,1) BETWEEN '1' AND '9')),
            updated_at TEXT NOT NULL
        ); PRAGMA user_version=2;`);
    });
    if (one('PRAGMA user_version').user_version === 2) transaction(() => {
        db.exec(`CREATE TABLE legacy_dispatch (
            seq INTEGER PRIMARY KEY AUTOINCREMENT,
            message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
            status TEXT NOT NULL CHECK(status IN ('waiting','pending','dispatched','skipped')),
            payload TEXT NOT NULL CHECK(json_valid(payload)),
            attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
            last_error TEXT,
            created_at TEXT NOT NULL,
            dispatched_at TEXT
        ); CREATE INDEX legacy_dispatch_pending ON legacy_dispatch(status,seq); PRAGMA user_version=3;`);
    });
    if (one('PRAGMA user_version').user_version === 3) transaction(() => {
        db.exec(`CREATE TABLE read_cursors (
            actor_id TEXT NOT NULL,
            conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
            through_inbound_seq TEXT NOT NULL CHECK(through_inbound_seq='0' OR (through_inbound_seq NOT GLOB '*[^0-9]*' AND substr(through_inbound_seq,1,1) BETWEEN '1' AND '9')),
            updated_at TEXT NOT NULL,
            PRIMARY KEY(actor_id,conversation_id)
        ); CREATE INDEX messages_unread ON messages(conversation_id,inbound_seq) WHERE inbound_seq IS NOT NULL;
        PRAGMA user_version=4;`);
    });
    if (one('PRAGMA user_version').user_version === 4) transaction(() => {
        db.exec(`ALTER TABLE conversations ADD COLUMN access_policy TEXT NOT NULL DEFAULT 'neutral' CHECK(access_policy IN ('allowed','ignored','neutral'));
        ALTER TABLE conversations ADD COLUMN automation_mode TEXT NOT NULL DEFAULT 'off' CHECK(automation_mode IN ('ai','human','off'));
        ALTER TABLE conversations ADD COLUMN lifecycle TEXT NOT NULL DEFAULT 'open' CHECK(lifecycle IN ('open','resolved'));
        ALTER TABLE conversations ADD COLUMN owner_id TEXT;
        ALTER TABLE conversations ADD COLUMN control_version TEXT NOT NULL DEFAULT '1' CHECK(control_version NOT GLOB '*[^0-9]*' AND substr(control_version,1,1) BETWEEN '1' AND '9');
        ALTER TABLE conversations ADD COLUMN context_version TEXT NOT NULL DEFAULT '1' CHECK(context_version NOT GLOB '*[^0-9]*' AND substr(context_version,1,1) BETWEEN '1' AND '9');
        ALTER TABLE conversations ADD COLUMN control_status TEXT NOT NULL DEFAULT 'confirmed' CHECK(control_status IN ('confirmed','taking_control'));
        ALTER TABLE conversations ADD COLUMN taken_at TEXT;
        ALTER TABLE conversations ADD COLUMN handoff_reason TEXT CHECK(handoff_reason IS NULL OR handoff_reason IN ('operator','customer_request','external_self','legacy_import','identity_conflict'));
        ALTER TABLE events ADD COLUMN actor_id TEXT;
        PRAGMA user_version=5;`);
    });
    if (one('PRAGMA user_version').user_version === 5) transaction(() => {
        db.exec(`ALTER TABLE conversations ADD COLUMN profile_key TEXT;
        ALTER TABLE conversations ADD COLUMN control_review_reason TEXT;
        CREATE TABLE control_policy (
            id INTEGER PRIMARY KEY CHECK(id=1),
            global_mode TEXT NOT NULL CHECK(global_mode IN ('allowed_all','ignored_all')),
            global_profile_key TEXT,
            policy_version TEXT NOT NULL DEFAULT '1' CHECK(policy_version NOT GLOB '*[^0-9]*' AND substr(policy_version,1,1) BETWEEN '1' AND '9'),
            requires_review INTEGER NOT NULL DEFAULT 0 CHECK(requires_review IN (0,1)),
            review_reason TEXT
        );
        INSERT INTO control_policy(id,global_mode,global_profile_key) VALUES(1,'ignored_all',NULL);
        CREATE TABLE control_authority (
            id INTEGER PRIMARY KEY CHECK(id=1),
            mode TEXT NOT NULL CHECK(mode IN ('legacy','sqlite')),
            migration_id TEXT,
            service_ready INTEGER NOT NULL DEFAULT 0 CHECK(service_ready IN (0,1)),
            changed_at TEXT
        );
        INSERT INTO control_authority(id,mode,migration_id,service_ready,changed_at) VALUES(1,'legacy',NULL,0,NULL);
        CREATE TABLE control_import_migrations (
            migration_id TEXT PRIMARY KEY,
            status TEXT NOT NULL CHECK(status IN ('staging','blocked','verified','cutover_applying','cutover','rolling_back','rolled_back')),
            base_epoch TEXT NOT NULL,
            base_seq TEXT NOT NULL,
            latest_run_id TEXT,
            started_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            cutover_at TEXT
        );
        CREATE TABLE control_import_runs (
            id TEXT PRIMARY KEY,
            migration_id TEXT NOT NULL REFERENCES control_import_migrations(migration_id),
            report_sha256 TEXT NOT NULL CHECK(length(report_sha256)=64),
            report_json TEXT NOT NULL CHECK(json_valid(report_json)),
            archive_epoch TEXT NOT NULL,
            archive_seq TEXT NOT NULL,
            status TEXT NOT NULL CHECK(status IN ('staging','blocked','verified','cutover_applying','cutover','rolling_back','rolled_back')),
            created_at TEXT NOT NULL,
            verified_at TEXT
        );
        CREATE INDEX control_import_runs_order ON control_import_runs(migration_id,created_at,id);
        CREATE TABLE control_import_entries (
            run_id TEXT NOT NULL REFERENCES control_import_runs(id) ON DELETE CASCADE,
            source_key TEXT NOT NULL,
            disposition TEXT NOT NULL CHECK(disposition IN ('imported','quarantined','excluded')),
            status TEXT NOT NULL CHECK(status IN ('pending','applied','quarantined','excluded')),
            entry_json TEXT NOT NULL CHECK(json_valid(entry_json)),
            PRIMARY KEY(run_id,source_key)
        );
        CREATE INDEX control_import_entries_pending ON control_import_entries(run_id,status,source_key);
        CREATE TABLE control_import_snapshots (
            migration_id TEXT NOT NULL REFERENCES control_import_migrations(migration_id) ON DELETE CASCADE,
            conversation_id TEXT NOT NULL REFERENCES conversations(id),
            before_state TEXT NOT NULL CHECK(json_valid(before_state)),
            applied_state TEXT NOT NULL CHECK(json_valid(applied_state)),
            applied INTEGER NOT NULL DEFAULT 0 CHECK(applied IN (0,1)),
            PRIMARY KEY(migration_id,conversation_id)
        );
        CREATE TABLE control_policy_snapshots (
            migration_id TEXT PRIMARY KEY REFERENCES control_import_migrations(migration_id) ON DELETE CASCADE,
            before_state TEXT NOT NULL CHECK(json_valid(before_state)),
            applied_state TEXT NOT NULL CHECK(json_valid(applied_state)),
            applied INTEGER NOT NULL DEFAULT 0 CHECK(applied IN (0,1))
        );
        PRAGMA user_version=6;`);
    });
    if (one('PRAGMA user_version').user_version === 6) transaction(() => {
        db.exec(`ALTER TABLE events RENAME TO events_v6;
        CREATE TABLE events (
            seq TEXT PRIMARY KEY CHECK(seq NOT GLOB '*[^0-9]*' AND substr(seq,1,1) BETWEEN '1' AND '9'),
            conversation_id TEXT REFERENCES conversations(id),
            message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL,
            actor_id TEXT,
            payload TEXT NOT NULL CHECK(json_valid(payload))
        );
        INSERT INTO events(seq,conversation_id,message_id,created_at,actor_id,payload)
            SELECT seq,conversation_id,message_id,created_at,actor_id,payload FROM events_v6;
        DROP TABLE events_v6;
        CREATE INDEX events_order ON events(length(seq),seq);
        CREATE INDEX events_retention ON events(created_at);
        CREATE TABLE control_operations (
            id TEXT PRIMARY KEY,
            conversation_id TEXT NOT NULL REFERENCES conversations(id),
            actor_id TEXT NOT NULL,
            type TEXT NOT NULL CHECK(type='takeover'),
            status TEXT NOT NULL CHECK(status IN ('taking_control','completed','failed')),
            control_version TEXT NOT NULL CHECK(control_version NOT GLOB '*[^0-9]*' AND substr(control_version,1,1) BETWEEN '1' AND '9'),
            uncertain_message_ids TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(uncertain_message_ids)),
            idempotency_key TEXT NOT NULL UNIQUE,
            request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
            created_at TEXT NOT NULL,
            completed_at TEXT
        );
        CREATE INDEX control_operations_pending ON control_operations(status,created_at,id);
        PRAGMA user_version=7;`);
        });
    if (one('PRAGMA user_version').user_version === 7) transaction(() => {
        db.exec(`CREATE TABLE outbound_intents (
            id TEXT PRIMARY KEY,
            idempotency_key TEXT NOT NULL UNIQUE CHECK(length(idempotency_key) BETWEEN 1 AND 256),
            request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
            account_id TEXT REFERENCES accounts(id),
            conversation_id TEXT REFERENCES conversations(id),
            channel TEXT NOT NULL CHECK(channel IN ('whatsapp','telegram')),
            destination TEXT NOT NULL CHECK(length(destination) BETWEEN 1 AND 512),
            actor_id TEXT NOT NULL,
            source TEXT NOT NULL CHECK(source IN ('human','ai','notice','campaign','command','system')),
            payload TEXT NOT NULL CHECK(json_valid(payload)),
            control_snapshot TEXT CHECK(control_snapshot IS NULL OR json_valid(control_snapshot)),
            policy TEXT CHECK(policy IS NULL OR json_valid(policy)),
            state TEXT NOT NULL CHECK(state IN ('intent','sending','accepted','rejected','delivery_unknown')),
            provider_message_id TEXT,
            provider_result TEXT CHECK(provider_result IS NULL OR json_valid(provider_result)),
            error_code TEXT,
            reconciliation_note TEXT,
            reconciled_by TEXT,
            reconciled_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            sending_at TEXT,
            completed_at TEXT
        );
        CREATE INDEX outbound_intents_state ON outbound_intents(state,updated_at,id);
        CREATE INDEX outbound_intents_conversation ON outbound_intents(conversation_id,created_at,id);
        PRAGMA user_version=8;`);
    });
    // A provider request may have taken effect before the previous process
    // lost its response. Keep it visible for reconciliation; never replay it.
    if (one('PRAGMA user_version').user_version === 8) transaction(() => {
        db.exec(`ALTER TABLE conversations ADD COLUMN context_through_seq TEXT NOT NULL DEFAULT '0'
            CHECK(context_through_seq='0' OR (context_through_seq NOT GLOB '*[^0-9]*' AND substr(context_through_seq,1,1) BETWEEN '1' AND '9'));
        ALTER TABLE messages ADD COLUMN archive_seq TEXT NOT NULL DEFAULT '0'
            CHECK(archive_seq='0' OR (archive_seq NOT GLOB '*[^0-9]*' AND substr(archive_seq,1,1) BETWEEN '1' AND '9'));
        UPDATE messages SET archive_seq=CAST(rowid AS TEXT);
        CREATE INDEX messages_ai_context ON messages(conversation_id,length(archive_seq),archive_seq);
        CREATE TABLE message_sequence (
            id INTEGER PRIMARY KEY CHECK(id=1),
            value TEXT NOT NULL CHECK(value='0' OR (value NOT GLOB '*[^0-9]*' AND substr(value,1,1) BETWEEN '1' AND '9'))
        );
        INSERT INTO message_sequence(id,value) SELECT 1,COALESCE(MAX(CAST(archive_seq AS INTEGER)),'0') FROM messages;
        PRAGMA user_version=9;`);
    });
    if (one('PRAGMA user_version').user_version === 9) transaction(() => {
        db.exec(`ALTER TABLE conversations ADD COLUMN handled_inbound_seq TEXT NOT NULL DEFAULT '0'
            CHECK(handled_inbound_seq='0' OR (handled_inbound_seq NOT GLOB '*[^0-9]*' AND substr(handled_inbound_seq,1,1) BETWEEN '1' AND '9'));
        ALTER TABLE conversations ADD COLUMN resume_after_inbound_seq TEXT NOT NULL DEFAULT '0'
            CHECK(resume_after_inbound_seq='0' OR (resume_after_inbound_seq NOT GLOB '*[^0-9]*' AND substr(resume_after_inbound_seq,1,1) BETWEEN '1' AND '9'));
        UPDATE conversations SET handled_inbound_seq=inbound_seq,resume_after_inbound_seq=inbound_seq;
        PRAGMA user_version=10;`);
    });
    if (one('PRAGMA user_version').user_version === 10) transaction(() => {
        db.exec(`CREATE INDEX messages_summary_period ON messages(occurred_at,inbound_seq,conversation_id);
        CREATE INDEX outbound_intents_summary_period ON outbound_intents(state,source,completed_at,conversation_id,channel);
        PRAGMA user_version=11;`);
    });
    if (one('PRAGMA user_version').user_version === 11) transaction(() => {
        db.exec(`CREATE TABLE attachments (
            id TEXT PRIMARY KEY,
            message_id TEXT UNIQUE REFERENCES messages(id) ON DELETE SET NULL,
            file_name TEXT NOT NULL CHECK(length(file_name) BETWEEN 1 AND 180),
            content_type TEXT NOT NULL CHECK(length(content_type) BETWEEN 1 AND 127),
            size INTEGER NOT NULL CHECK(size BETWEEN 1 AND 16777216),
            sha256 TEXT NOT NULL CHECK(length(sha256)=64),
            captured_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            state TEXT NOT NULL CHECK(state IN ('available','delete_pending'))
        );
        CREATE INDEX attachments_retention ON attachments(state,expires_at,id);
        PRAGMA user_version=12;`);
    });
    if (one('PRAGMA user_version').user_version === 12) transaction(() => {
        db.exec(`CREATE VIRTUAL TABLE message_search USING fts5(message_id UNINDEXED,conversation_id UNINDEXED,body,
            tokenize='unicode61 remove_diacritics 2');
        CREATE TRIGGER messages_search_insert AFTER INSERT ON messages WHEN ${searchableMessageSql('NEW')} BEGIN
            INSERT INTO message_search(rowid,message_id,conversation_id,body)
            VALUES(NEW.rowid,NEW.id,NEW.conversation_id,${searchBodySql('NEW')});
        END;
        CREATE TRIGGER messages_search_update AFTER UPDATE OF payload,conversation_id ON messages BEGIN
            DELETE FROM message_search WHERE rowid=OLD.rowid;
            INSERT INTO message_search(rowid,message_id,conversation_id,body)
            SELECT NEW.rowid,NEW.id,NEW.conversation_id,${searchBodySql('NEW')} WHERE ${searchableMessageSql('NEW')};
        END;
        CREATE TRIGGER messages_search_delete AFTER DELETE ON messages BEGIN
            DELETE FROM message_search WHERE rowid=OLD.rowid;
        END;
        INSERT INTO message_search(rowid,message_id,conversation_id,body)
        SELECT rowid,id,conversation_id,${searchBodySql('messages')} FROM messages
        WHERE ${searchableMessageSql('messages')};
        PRAGMA user_version=13;`);
    });
    if (one('PRAGMA user_version').user_version === 13) transaction(() => {
        db.exec(`CREATE TABLE assistant_tool_invocations (
            invocation_key TEXT PRIMARY KEY CHECK(length(invocation_key)=64 AND invocation_key NOT GLOB '*[^a-f0-9]*'),
            request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND request_fingerprint NOT GLOB '*[^a-f0-9]*'),
            result_fingerprint TEXT CHECK(result_fingerprint IS NULL OR
                (length(result_fingerprint)=64 AND result_fingerprint NOT GLOB '*[^a-f0-9]*')),
            actor_id TEXT NOT NULL,
            conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
            tool_name TEXT NOT NULL CHECK(tool_name='conversation.search_messages'),
            effect TEXT NOT NULL CHECK(effect='read'),
            status TEXT NOT NULL CHECK(status IN ('completed','failed','denied')),
            attempt_count INTEGER NOT NULL CHECK(attempt_count>=1),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX assistant_tool_invocations_retention ON assistant_tool_invocations(created_at,invocation_key);
        CREATE INDEX assistant_tool_invocations_conversation ON assistant_tool_invocations(conversation_id,created_at,invocation_key);
        PRAGMA user_version=14;`);
    });
    if (one('PRAGMA user_version').user_version === 14) transaction(() => {
        db.exec(`CREATE TABLE telegram_admin_inbox (
            account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            update_id TEXT NOT NULL CHECK(length(update_id) BETWEEN 1 AND 20 AND update_id NOT GLOB '*[^0-9]*'),
            payload TEXT,
            payload_sha256 TEXT NOT NULL CHECK(length(payload_sha256)=64 AND payload_sha256 NOT GLOB '*[^a-f0-9]*'),
            status TEXT NOT NULL CHECK(status IN ('pending','processing','completed','uncertain')),
            attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
            result_code TEXT,
            received_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            completed_at TEXT,
            PRIMARY KEY(account_id,update_id),
            CHECK((status IN ('pending','processing') AND payload IS NOT NULL) OR
                (status IN ('completed','uncertain') AND payload IS NULL))
        );
        CREATE INDEX telegram_admin_inbox_pending ON telegram_admin_inbox(status,received_at,account_id,update_id);
        PRAGMA user_version=15;`);
    });
    if (one('PRAGMA user_version').user_version === 15) transaction(() => {
        db.exec(`ALTER TABLE legacy_dispatch ADD COLUMN resume_metadata TEXT
            CHECK(resume_metadata IS NULL OR json_valid(resume_metadata));
        CREATE INDEX legacy_dispatch_resume_metadata ON legacy_dispatch(message_id)
            WHERE resume_metadata IS NOT NULL;`);
        const cutoff = new Date(Date.now() - RESUME_METADATA_RETENTION_MS).toISOString();
        const eligible = all(`SELECT d.message_id,d.payload FROM legacy_dispatch d
            JOIN messages m ON m.id=d.message_id
            WHERE d.status IN ('pending','waiting') AND m.ingested_at>=?`, cutoff);
        for (const row of eligible) {
            const resumeMetadata = resumeMetadataFromRoute(row.payload);
            if (resumeMetadata) run('UPDATE legacy_dispatch SET resume_metadata=? WHERE message_id=?', resumeMetadata, row.message_id);
        }
        db.exec('PRAGMA user_version=16;');
    });
    if (one('PRAGMA user_version').user_version === 16) transaction(() => {
        db.exec(`ALTER TABLE outbound_intents ADD COLUMN payload_fingerprint TEXT NOT NULL
            DEFAULT '0000000000000000000000000000000000000000000000000000000000000000'
            CHECK(length(payload_fingerprint)=64 AND payload_fingerprint NOT GLOB '*[^a-f0-9]*');
        ALTER TABLE outbound_intents ADD COLUMN redacted_at TEXT;
        CREATE INDEX outbound_intents_retention ON outbound_intents(state,created_at,id);`);
        for (const row of all('SELECT id,payload FROM outbound_intents')) {
            const payloadFingerprint = createHash('sha256').update(stable(JSON.parse(row.payload))).digest('hex');
            run('UPDATE outbound_intents SET payload_fingerprint=? WHERE id=?', payloadFingerprint, row.id);
        }
        db.exec('PRAGMA user_version=17;');
    });
    // A process can fail after claiming an admin command and before recording its
    // result. Never replay that ambiguous effect; preserve only its receipt.
    run(`UPDATE telegram_admin_inbox SET status='uncertain',payload=NULL,
        result_code='PROCESS_RESTARTED_DURING_COMMAND',updated_at=?,completed_at=? WHERE status='processing'`,
    new Date().toISOString(), new Date().toISOString());
    if (one("SELECT id FROM outbound_intents WHERE state='sending' LIMIT 1")) transaction(() => {
        run(`UPDATE outbound_intents SET state='delivery_unknown',error_code='PROCESS_RESTARTED_DURING_SEND',
            updated_at=?,completed_at=? WHERE state='sending'`, new Date().toISOString(), new Date().toISOString());
    });
    if (one('PRAGMA integrity_check').integrity_check !== 'ok' || all('PRAGMA foreign_key_check').length) fail('ARCHIVE_CORRUPT');
    const incompleteCutover = one("SELECT migration_id FROM control_import_migrations WHERE status IN ('cutover_applying','rolling_back') LIMIT 1");
    if (incompleteCutover && !workerData.controlRecovery) fail('CONTROL_CUTOVER_RECOVERY_REQUIRED');
    if (workerData.restore) transaction(() => {
        while (purge({ now: new Date().toISOString(), limit: 1000 }).remaining) { /* bounded SQL batches before exposure */ }
        run('DELETE FROM events');
        run('UPDATE archive_meta SET epoch=? WHERE id=1', randomUUID());
    });
    // No STT work survives the sole owner's restart. Do not resume/replay it.
    // Keyset batches avoid retaining the entire pending set in memory.
    let after = '';
    for (;;) {
        const pending = all("SELECT id FROM messages WHERE id>? AND json_extract(payload,'$.content.type')='audio' AND json_extract(payload,'$.content.transcriptionStatus')='pending' ORDER BY id LIMIT 500", after);
        if (!pending.length) break;
        transaction(() => pending.forEach(row => updateTranscription({ messageId: row.id, expectedStatus: 'pending', status: 'failed' })));
        after = pending[pending.length - 1].id;
    }
    expireResumeMetadata();
    resumeMetadataSweepTimer = setInterval(() => {
        try { expireResumeMetadata(); } catch { /* Retry on the next interval or resume request. */ }
    }, RESUME_METADATA_CLEANUP_INTERVAL_MS);
    resumeMetadataSweepTimer.unref();
    return { ...snapshot(), schemaVersion: 17, journalMode: one('PRAGMA journal_mode').journal_mode,
        synchronous: one('PRAGMA synchronous').synchronous, threadId: require('node:worker_threads').threadId };
}
function registerAccount(input) {
    if (input.id !== undefined) assertValid('Id', input.id);
    if (!['telegram','whatsapp'].includes(input.channel) || typeof input.providerKey !== 'string' || !input.providerKey.length || input.providerKey.length > 256) fail('INVALID_ACCOUNT');
    const remote = one('SELECT * FROM accounts WHERE channel=? AND provider_key=?', input.channel, input.providerKey);
    if (remote) {
        if (input.id !== undefined && remote.id !== input.id) fail('ACCOUNT_CONFLICT');
        return remote;
    }
    const id = input.id ?? randomUUID();
    if (one('SELECT id FROM accounts WHERE id=?', id)) fail('ACCOUNT_CONFLICT');
    run('INSERT INTO accounts VALUES(?,?,?)', id, input.channel, input.providerKey);
    return one('SELECT * FROM accounts WHERE id=?', id);
}
function telegramCursor(accountId) {
    assertValid('Id', accountId);
    const account = one('SELECT channel FROM accounts WHERE id=?', accountId);
    if (!account || account.channel !== 'telegram') fail('ACCOUNT_MISMATCH');
    return one('SELECT last_update_id FROM telegram_cursors WHERE account_id=?', accountId)?.last_update_id ?? null;
}
function canonicalUpdateId(value) {
    if (typeof value !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(value)) fail('INVALID_TELEGRAM_UPDATE_ID');
    if (BigInt(value) > 18446744073709551615n) fail('INVALID_TELEGRAM_UPDATE_ID');
    return value;
}
function captureTelegramAdminMessage(accountId, updateId, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_TELEGRAM_ADMIN_MESSAGE');
    const chatId = input.chatId;
    const messageId = input.providerMessageId;
    const message = input.message;
    if (typeof chatId !== 'string' || !/^-?(0|[1-9]\d{0,19})$/.test(chatId) || chatId === '-0'
        || BigInt(chatId.startsWith('-') ? chatId.slice(1) : chatId) > 18446744073709551615n
        || typeof messageId !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(messageId)
        || BigInt(messageId) > 18446744073709551615n
        || typeof input.occurredAt !== 'string' || !message || typeof message !== 'object' || Array.isArray(message)
        || message.channel !== 'telegram' || message.remoteId !== `telegram:${chatId}` || message.rawId !== chatId
        || typeof message.text !== 'string' || !message.text.length || !message.text.isWellFormed()
        || Buffer.byteLength(message.text) > 65536 || !message.metadata || message.metadata.isAdminChannel !== true) {
        fail('INVALID_TELEGRAM_ADMIN_MESSAGE');
    }
    assertValid('Timestamp', input.occurredAt);
    const payload = stable(message);
    const fingerprint = createHash('sha256').update(payload).digest('hex');
    const existing = one('SELECT payload_sha256,status,result_code FROM telegram_admin_inbox WHERE account_id=? AND update_id=?', accountId, updateId);
    if (existing) {
        if (existing.payload_sha256 !== fingerprint) fail('TELEGRAM_ADMIN_IDENTITY_CONFLICT');
        return { status: 'existing', resultCode: existing.result_code ?? null };
    }
    const now = new Date().toISOString();
    run(`INSERT INTO telegram_admin_inbox(account_id,update_id,payload,payload_sha256,status,attempt_count,
        result_code,received_at,updated_at,completed_at) VALUES(?,?,?,?,'pending',0,NULL,?,?,NULL)`,
    accountId, updateId, payload, fingerprint, input.occurredAt, now);
    return { status: 'queued', resultCode: null };
}
function captureTelegramBatch(input) {
    assertValid('Id', input.accountId);
    if (!Array.isArray(input.updates) || input.updates.length > 100) fail('INVALID_TELEGRAM_BATCH');
    const account = one('SELECT channel FROM accounts WHERE id=?', input.accountId);
    if (!account || account.channel !== 'telegram') fail('ACCOUNT_MISMATCH');
    const row = one('SELECT last_update_id FROM telegram_cursors WHERE account_id=?', input.accountId);
    let cursor = row?.last_update_id ?? null;
    let previousInBatch = null;
    const results = [];
    for (const update of input.updates) {
        const updateId = canonicalUpdateId(update?.updateId);
        const value = BigInt(updateId);
        if (previousInBatch !== null && value <= previousInBatch) fail('INVALID_TELEGRAM_BATCH');
        previousInBatch = value;
        if (cursor !== null && value <= BigInt(cursor)) {
            results.push({ updateId, status: 'stale' });
            continue;
        }
        if (update.edit !== undefined && update.edit !== null) {
            const edit = update.edit;
            if (edit.identity?.accountId !== input.accountId || edit.identity?.channel !== 'telegram'
                || edit.identity?.kind !== 'telegram_chat_id' || !edit.providerMessageId) fail('INVALID_TELEGRAM_EDIT');
            const result = editProviderMessage(edit);
            results.push({ updateId, status: result.status === 'missing' ? 'excluded' : result.status, result });
        } else if (update.adminInbox !== undefined && update.adminInbox !== null) {
            const result = captureTelegramAdminMessage(input.accountId, updateId, update.adminInbox);
            results.push({ updateId, status: 'admin_queued', result });
        } else if (update.message !== null) {
            const message = update.message;
            if (message.identity?.accountId !== input.accountId || message.identity?.channel !== 'telegram'
                || message.identity?.kind !== 'telegram_chat_id' || message.source !== 'live'
                || message.direction !== 'inbound' || message.authorKind !== 'customer') fail('INVALID_TELEGRAM_CAPTURE');
            const result = ingest(message);
            results.push({ updateId, status: result.status, result });
        } else results.push({ updateId, status: 'excluded' });
        cursor = updateId;
    }
    if (cursor !== null && cursor !== (row?.last_update_id ?? null)) {
        run(`INSERT INTO telegram_cursors(account_id,last_update_id,updated_at) VALUES(?,?,?)
            ON CONFLICT(account_id) DO UPDATE SET last_update_id=excluded.last_update_id,updated_at=excluded.updated_at`,
        input.accountId, cursor, new Date().toISOString());
    }
    pruneRetainedEvents();
    return { lastUpdateId: cursor, results };
}
function pendingTelegramAdminInbox(input = {}) {
    const limit = input.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) fail('INVALID_LIMIT');
    if (one('PRAGMA user_version').user_version < 15) return [];
    return all(`SELECT account_id,update_id,payload_sha256,attempt_count,received_at
        FROM telegram_admin_inbox WHERE status='pending' ORDER BY received_at,account_id,length(update_id),update_id LIMIT ?`, limit)
        .map(row => ({ accountId: row.account_id, updateId: row.update_id,
            idempotencyKey: `telegram:${row.account_id}:${row.update_id}`, fingerprint: row.payload_sha256,
            attemptCount: row.attempt_count, receivedAt: row.received_at }));
}
function telegramAdminInboxStatus() {
    if (one('PRAGMA user_version').user_version < 15) return { pending: 0, processing: 0, completed: 0, uncertain: 0 };
    const counts = Object.fromEntries(all('SELECT status,COUNT(*) count FROM telegram_admin_inbox GROUP BY status')
        .map(row => [row.status, row.count]));
    return { pending: counts.pending ?? 0, processing: counts.processing ?? 0,
        completed: counts.completed ?? 0, uncertain: counts.uncertain ?? 0 };
}
function claimTelegramAdminInbox(input) {
    assertValid('Id', input?.accountId);
    const updateId = canonicalUpdateId(input?.updateId);
    const now = new Date().toISOString();
    const changed = run(`UPDATE telegram_admin_inbox SET status='processing',attempt_count=attempt_count+1,
        updated_at=?,result_code=NULL WHERE account_id=? AND update_id=? AND status='pending'`,
    now, input.accountId, updateId).changes;
    const row = one('SELECT status,payload,attempt_count FROM telegram_admin_inbox WHERE account_id=? AND update_id=?',
        input.accountId, updateId);
    if (!row) return { status: 'missing' };
    if (!changed) return { status: row.status };
    return { status: 'claimed', message: JSON.parse(row.payload), attemptCount: row.attempt_count };
}
function finishTelegramAdminInbox(input) {
    assertValid('Id', input?.accountId);
    const updateId = canonicalUpdateId(input?.updateId);
    const status = input.status === 'completed' ? 'completed' : input.status === 'uncertain' ? 'uncertain' : null;
    if (!status || typeof input.resultCode !== 'string' || !/^[A-Z0-9_]{1,64}$/.test(input.resultCode)) fail('INVALID_TELEGRAM_ADMIN_RESULT');
    const now = new Date().toISOString();
    const changed = run(`UPDATE telegram_admin_inbox SET status=?,payload=NULL,result_code=?,updated_at=?,completed_at=?
        WHERE account_id=? AND update_id=? AND status='processing'`, status, input.resultCode, now, now,
    input.accountId, updateId).changes;
    return { status: changed ? status : one('SELECT status FROM telegram_admin_inbox WHERE account_id=? AND update_id=?',
        input.accountId, updateId)?.status ?? 'missing' };
}
function lookup(key) {
    assertValid('IdentityKey', key);
    const account = one('SELECT channel FROM accounts WHERE id=?', key.accountId);
    if (!account || account.channel !== key.channel) fail('ACCOUNT_MISMATCH');
    return one('SELECT * FROM identities WHERE account_id=? AND kind=? AND exact_value=?', key.accountId, key.kind, key.exactValue);
}
function resolve(key) {
    const existing = lookup(key);
    if (existing) return existing;
    const id = randomUUID(), contact = randomUUID(), conversation = randomUUID();
    run('INSERT INTO contacts VALUES(?,?)', contact, key.accountId);
    run('INSERT INTO conversations(id,account_id,contact_id,canonical_id) VALUES(?,?,?,?)', conversation, key.accountId, contact, id);
    run('INSERT INTO identities VALUES(?,?,?,?,?,?,?)', id, key.accountId, key.channel, key.kind, key.exactValue, id, conversation);
    return lookup(key);
}
function quarantine(reason, conversation, other = null) {
    const id = randomUUID();
    run('INSERT INTO quarantine VALUES(?,?,?,?,?)', id, reason, conversation, other, new Date().toISOString());
    run('UPDATE conversations SET requires_review=1 WHERE id=? OR id=?', conversation, other);
    return { status: 'quarantined', quarantineId: id };
}
function bindAlias(input) {
    if (!input.evidence || !['adapter','admin'].includes(input.evidence.kind) || typeof input.evidence.reference !== 'string' || !input.evidence.reference.length || input.evidence.reference.length > 256) fail('UNVERIFIED_ALIAS');
    assertValid('IdentityKey', input.alias);
    if (input.canonical.accountId !== input.alias.accountId || input.canonical.channel !== input.alias.channel) fail('ACCOUNT_MISMATCH');
    const canonical = resolve(input.canonical), alias = lookup(input.alias);
    if (alias && alias.canonical_id !== canonical.canonical_id) return quarantine('ALIAS_CONFLICT', canonical.conversation_id, alias.conversation_id);
    if (alias) return { status: 'existing', identity: alias };
    const id = randomUUID();
    run('INSERT INTO identities VALUES(?,?,?,?,?,?,?)', id, input.alias.accountId, input.alias.channel, input.alias.kind, input.alias.exactValue, canonical.canonical_id, canonical.conversation_id);
    run('INSERT INTO aliases VALUES(?,?,?,?,?)', id, canonical.canonical_id, input.evidence.kind, input.evidence.reference, new Date().toISOString());
    // All aliases reference the existing canonical key, including old fingerprints.
    // Two already independent histories are quarantined, never silently merged.
    return { status: 'linked', identity: lookup(input.alias) };
}
function stable(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
}
function replyTarget(identity, providerMessageId) {
    if (providerMessageId == null) return null;
    assertValid('ProviderMessageId', providerMessageId);
    return one(`SELECT m.id FROM fingerprints f JOIN messages m ON m.id=f.message_id
        WHERE f.account_id=? AND f.canonical_id=? AND f.provider_id=? AND m.conversation_id=?`,
    identity.account_id, identity.canonical_id, providerMessageId, identity.conversation_id)?.id ?? null;
}
const LEGACY_METADATA = new Set(['pushName','savedName','phoneNumber','lid','isBusiness','country','isFromMe','isAdminChannel']);
function legacyDispatch(input, message) {
    const value = input.legacyDispatch;
    if (value == null) return null;
    if (!value || typeof value !== 'object' || Array.isArray(value) || !value.message
        || typeof value.message !== 'object' || Array.isArray(value.message)) fail('INVALID_LEGACY_DISPATCH');
    const envelope = value.message, metadata = envelope.metadata;
    if (envelope.channel !== input.identity.channel || !['whatsapp','telegram'].includes(envelope.channel)
        || envelope.rawId !== input.identity.exactValue
        || envelope.channel === 'whatsapp' && !['whatsapp_jid','whatsapp_lid'].includes(input.identity.kind)
        || envelope.channel === 'telegram' && input.identity.kind !== 'telegram_chat_id'
        || typeof envelope.rawId !== 'string' || !envelope.rawId.length || envelope.rawId.length > 256
        || envelope.remoteId !== `${envelope.channel}:${envelope.rawId}`
        || typeof envelope.text !== 'string' || !envelope.text.isWellFormed() || Buffer.byteLength(envelope.text) > 65536
        || typeof envelope.transcript !== 'string' || !envelope.transcript.isWellFormed() || Buffer.byteLength(envelope.transcript) > 65536
        || typeof envelope.isAudio !== 'boolean' || !metadata || typeof metadata !== 'object' || Array.isArray(metadata)
        || Object.keys(metadata).some(key => !LEGACY_METADATA.has(key))
        || metadata.isFromMe !== false || metadata.isAdminChannel !== false
        || typeof value.waitForTranscription !== 'boolean') fail('INVALID_LEGACY_DISPATCH');
    for (const key of ['pushName','savedName','phoneNumber','lid','country']) {
        if (metadata[key] != null && (typeof metadata[key] !== 'string' || !metadata[key].isWellFormed() || metadata[key].length > 256)) fail('INVALID_LEGACY_DISPATCH');
    }
    for (const key of ['isBusiness','isFromMe','isAdminChannel']) if (metadata[key] !== undefined && typeof metadata[key] !== 'boolean') fail('INVALID_LEGACY_DISPATCH');
    if (input.source !== 'live' || input.direction !== 'inbound' || input.authorKind !== 'customer'
        || message.content.type === 'oversized' || message.content.type === 'unsupported') fail('INVALID_LEGACY_DISPATCH');
    const waiting = value.waitForTranscription;
    if (waiting && (message.content.type !== 'audio' || !envelope.isAudio || envelope.text || envelope.transcript)) fail('INVALID_LEGACY_DISPATCH');
    if (!waiting) {
        const storedText = message.content.type === 'text' ? message.content.text : message.content.caption || '';
        if (!storedText || envelope.text !== storedText || envelope.transcript) fail('INVALID_LEGACY_DISPATCH');
    }
    // Message text/transcript already live in messages.payload. Keep only the
    // small StandardMessage routing and contact envelope in this outbox.
    const routing = { channel: envelope.channel, remoteId: envelope.remoteId, rawId: envelope.rawId,
        isAudio: envelope.isAudio, metadata };
    return { status: waiting ? 'waiting' : 'pending', payload: JSON.stringify(routing),
        resumeMetadata: resumeMetadataFromRoute(JSON.stringify(routing)) };
}
function ingest(input) {
    const identity = resolve(input.identity);
    const c = one('SELECT * FROM conversations WHERE id=?', identity.conversation_id);
    const now = new Date().toISOString();
    const providerId = input.providerMessageId ?? null;
    if (providerId !== null) assertValid('ProviderMessageId', providerId);
    if (!['live','history','import','panel','automation'].includes(input.source)) fail('INVALID_SOURCE');
    if (input.actorId != null) assertValid('Id', input.actorId);
    if (input.clientMessageId != null) assertValid('Id', input.clientMessageId);
    if (input.source === 'panel' && (input.direction !== 'outbound' || input.authorKind !== 'operator'
        || !input.actorId || !input.clientMessageId)) fail('INVALID_PANEL_MESSAGE');
    if (input.source === 'automation' && (input.direction !== 'outbound' || input.authorKind !== 'ai')) fail('INVALID_AUTOMATION_MESSAGE');
    let content = input.content;
    const storedText = content?.type === 'text' ? content.text : content?.caption;
    if (typeof storedText === 'string' && Buffer.byteLength(storedText) > 65536) {
        content = { type: 'oversized', originalBytes: Buffer.byteLength(storedText), reason: 'text_limit' };
    }
    if (input.replyPreview != null) assertValid('StoredText', input.replyPreview);
    const replyToId = replyTarget(identity, input.replyToProviderMessageId);
    const draft = {
        id: randomUUID(), conversationId: c.id, providerMessageId: providerId, clientMessageId: input.clientMessageId ?? null,
        inboundSeq: input.direction === 'inbound' && input.source === 'live' ? String(BigInt(c.inbound_seq) + 1n) : null,
        direction: input.direction, authorKind: ['panel','automation'].includes(input.source) ? input.authorKind
            : input.direction === 'outbound' && input.source !== 'live' ? 'unknown' : input.authorKind,
        actorId: input.actorId ?? null, content,
        occurredAt: input.occurredAt, ingestedAt: now, deliveryStatus: input.direction === 'inbound' ? 'received' : 'sent',
        replyToId, ...(!replyToId && input.replyPreview ? { replyPreview: input.replyPreview } : {}), source: input.source,
        deduplicationQuality: providerId === null ? 'unknown' : 'provider_id'
    };
    assertValid('Message', draft);
    draft.occurredAt = new Date(draft.occurredAt).toISOString();
    const dispatch = legacyDispatch(input, draft);
    const digest = createHash('sha256').update(draft.direction + ':' + stable(input.content)).digest('hex');
    const previous = providerId === null ? null : one('SELECT * FROM fingerprints WHERE account_id=? AND canonical_id=? AND provider_id=?', input.identity.accountId, identity.canonical_id, providerId);
    if (previous) {
        if (previous.digest !== digest) return quarantine('MESSAGE_CONFLICT', c.id);
        if (one('SELECT id FROM messages WHERE id=?', previous.message_id)) run('INSERT OR IGNORE INTO provenance VALUES(?,?,?)', previous.message_id, identity.id, input.source);
        return { status: 'duplicate', messageId: previous.message_id, conversationId: c.id };
    }
    const archiveSeq = String(BigInt(one('SELECT value FROM message_sequence WHERE id=1').value) + 1n);
    run('UPDATE message_sequence SET value=? WHERE id=1', archiveSeq);
    run(`INSERT INTO messages(id,conversation_id,occurred_at,ingested_at,inbound_seq,source,payload,archive_seq)
        VALUES(?,?,?,?,?,?,?,?)`, draft.id, c.id, draft.occurredAt, now, draft.inboundSeq, draft.source,
    JSON.stringify(draft), archiveSeq);
    run('INSERT INTO provenance VALUES(?,?,?)', draft.id, identity.id, draft.source);
    if (providerId !== null) run('INSERT INTO fingerprints VALUES(?,?,?,?,?,?)', input.identity.accountId, identity.canonical_id, providerId, draft.id, digest, now);
    const aggregate = String(BigInt(c.aggregate_version) + 1n);
    run(`UPDATE conversations SET aggregate_version=?,inbound_seq=?,last_activity_at=MAX(COALESCE(last_activity_at,''),?),
        lifecycle=CASE WHEN ?='live' AND ?='inbound' THEN 'open' ELSE lifecycle END,
        capturing_since=CASE WHEN ?='live' THEN COALESCE(capturing_since,?) ELSE capturing_since END,
        history_observed=CASE WHEN ? IN ('history','import') THEN 1 ELSE history_observed END WHERE id=?`,
    aggregate, draft.inboundSeq ?? c.inbound_seq, draft.occurredAt, draft.source, draft.direction,
    draft.source, now, draft.source, c.id);
    const event = appendMessageEvent(draft, aggregate, 'message.created', now);
    if (dispatch && c.requires_review === 0) {
        run('INSERT INTO legacy_dispatch(message_id,status,payload,created_at,resume_metadata) VALUES(?,?,?,?,?)',
            draft.id, dispatch.status, dispatch.payload, now, dispatch.resumeMetadata);
    }
    return { status: 'created', message: draft, event };
}
function appendMessageEvent(message, aggregate, type, now) {
    const cursor = snapshot();
    cursor.seq = String(BigInt(cursor.seq) + 1n);
    const event = assertValid('Event', { schemaVersion: 1, cursor, type, occurredAt: now,
        data: { conversationId: message.conversationId, messageId: message.id, aggregateVersion: aggregate } });
    run('INSERT INTO events(seq,conversation_id,message_id,created_at,actor_id,payload) VALUES(?,?,?,?,?,?)',
        cursor.seq, message.conversationId, message.id, now, message.actorId ?? null, JSON.stringify(event));
    run('UPDATE archive_meta SET seq=? WHERE id=1', cursor.seq);
    return event;
}
function providerMessageTarget(input) {
    assertValid('IdentityKey', input?.identity);
    assertValid('ProviderMessageId', input?.providerMessageId);
    const identity = lookup(input.identity);
    if (!identity) return null;
    const row = one(`SELECT m.id,m.payload FROM fingerprints f JOIN messages m ON m.id=f.message_id
        WHERE f.account_id=? AND f.canonical_id=? AND f.provider_id=? AND m.conversation_id=?`,
    identity.account_id, identity.canonical_id, input.providerMessageId, identity.conversation_id);
    return row ? { row, identity } : null;
}
function bumpMessageContentVersion(message, now) {
    const conversation = one('SELECT aggregate_version,context_version FROM conversations WHERE id=?', message.conversationId);
    const aggregateVersion = String(BigInt(conversation.aggregate_version) + 1n);
    const contextVersion = String(BigInt(conversation.context_version) + 1n);
    run('UPDATE messages SET payload=? WHERE id=?', JSON.stringify(message), message.id);
    run('UPDATE conversations SET aggregate_version=?,context_version=? WHERE id=?',
        aggregateVersion, contextVersion, message.conversationId);
    return appendMessageEvent(message, aggregateVersion, 'message.updated', now);
}
function editProviderMessage(input) {
    assertValid('MessageContent', input?.content);
    assertValid('Timestamp', input?.editedAt);
    const target = providerMessageTarget(input);
    if (!target) return { status: 'missing' };
    const message = JSON.parse(target.row.payload);
    if (message.deletedAt) return { status: 'deleted', message };
    const editedAt = new Date(input.editedAt).toISOString();
    if (message.editedAt && Date.parse(message.editedAt) > Date.parse(editedAt)) return { status: 'unchanged', message };
    const previous = message.content;
    let content = input.content;
    let replacedAttachmentId = null;
    let captureAttachment = ['audio','image','video','document'].includes(content.type) && !previous.attachmentId;
    if (previous.attachmentId) {
        if (content.type === previous.type) {
            captureAttachment = false;
            content = { ...content, availability: 'available', attachmentId: previous.attachmentId,
                transcript: previous.transcript ?? content.transcript,
                transcriptionStatus: previous.transcriptionStatus ?? content.transcriptionStatus };
        } else {
            replacedAttachmentId = previous.attachmentId;
            run("UPDATE attachments SET state='delete_pending' WHERE id=? AND state='available'", replacedAttachmentId);
            captureAttachment = ['audio','image','video','document'].includes(content.type);
        }
    }
    const previousReply = message.replyToId;
    const replyToId = input.replyToProviderMessageId === undefined
        ? previousReply : replyTarget(target.identity, input.replyToProviderMessageId);
    const replyPreview = input.replyToProviderMessageId === undefined ? message.replyPreview
        : replyToId ? undefined : input.replyPreview;
    if (input.replyPreview != null) assertValid('StoredText', input.replyPreview);
    if (stable(previous) === stable(content) && previousReply === replyToId
        && message.replyPreview === replyPreview && message.editedAt === editedAt) return { status: 'unchanged', message };
    if (stable(previous) === stable(content) && previousReply === replyToId && message.replyPreview === replyPreview) {
        // Keep provider edit time even if its only changed field was metadata.
        message.editedAt = editedAt;
        assertValid('Message', message);
        const event = bumpMessageContentVersion(message, editedAt);
        return { status: 'updated', message, event, replacedAttachmentId, captureAttachment };
    }
    message.content = content;
    message.replyToId = replyToId;
    if (replyPreview === undefined) delete message.replyPreview; else message.replyPreview = replyPreview;
    message.editedAt = editedAt;
    assertValid('Message', message);
    const event = bumpMessageContentVersion(message, editedAt);
    return { status: 'updated', message, event, replacedAttachmentId, captureAttachment };
}
function deleteProviderMessage(input) {
    const target = providerMessageTarget(input);
    if (!target) return { status: 'missing' };
    const message = JSON.parse(target.row.payload);
    if (message.deletedAt) return { status: 'unchanged', message };
    const deletedAt = input.deletedAt ? new Date(input.deletedAt).toISOString() : new Date().toISOString();
    if (input.deletedAt) assertValid('Timestamp', input.deletedAt);
    const attachmentId = message.content?.attachmentId;
    if (attachmentId) run("UPDATE attachments SET state='delete_pending' WHERE id=? AND state='available'", attachmentId);
    message.content = { type: 'unsupported', availability: 'not_stored', transcript: null, transcriptionStatus: 'not_requested' };
    message.deletedAt = deletedAt;
    assertValid('Message', message);
    const event = bumpMessageContentVersion(message, deletedAt);
    return { status: 'deleted', message, event, attachmentId: attachmentId ?? null };
}
function controlStateFromRow(row) {
    return { accessPolicy: row.access_policy, automationMode: row.automation_mode,
        lifecycle: row.lifecycle, ownerId: row.owner_id, controlVersion: row.control_version,
        contextVersion: row.context_version, status: row.control_status, takenAt: row.taken_at,
        handoffReason: row.handoff_reason, profileKey: row.profile_key ?? null,
        requiresReview: row.requires_review === 1,
        reviewReasons: row.control_review_reason ? row.control_review_reason.split(',').filter(Boolean) : [] };
}
function controlState(conversationId) {
    assertValid('Id', conversationId);
    const row = one('SELECT * FROM conversations WHERE id=?', conversationId);
    return row ? controlStateFromRow(row) : null;
}
function resumeCandidateText(message) {
    const content = message.content;
    if (content.type === 'text') return content.text;
    return content.transcript || content.caption || '';
}
function pendingResumeSnapshot(conversationId) {
    assertValid('Id', conversationId);
    const conversation = one(`SELECT c.*,a.channel FROM conversations c
        JOIN accounts a ON a.id=c.account_id WHERE c.id=?`, conversationId);
    if (!conversation) return null;
    const control = controlStateFromRow(conversation);
    if (control.automationMode !== 'human' || control.status !== 'confirmed' || control.lifecycle !== 'open') {
        fail('PENDING_RESUME_NOT_AVAILABLE');
    }
    const policy = controlPolicy();
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const unhandled = `(length(m.inbound_seq)>length(c.handled_inbound_seq)
        OR (length(m.inbound_seq)=length(c.handled_inbound_seq) AND m.inbound_seq>c.handled_inbound_seq))`;
    const recentLive = `m.conversation_id=? AND m.source='live' AND m.inbound_seq IS NOT NULL
        AND ${unhandled} AND m.ingested_at>=? AND json_extract(m.payload,'$.direction')='inbound'
        AND json_extract(m.payload,'$.authorKind')='customer'`;
    const unresolved = one(`SELECT COUNT(*) n FROM outbound_intents
        WHERE conversation_id=? AND source IN ('ai','human') AND state IN ('sending','delivery_unknown')`, conversationId).n;
    const excludedPendingDispatchCount = one(`SELECT COUNT(*) n FROM messages m
        JOIN conversations c ON c.id=m.conversation_id JOIN legacy_dispatch d ON d.message_id=m.id
        WHERE ${recentLive} AND d.status IN ('pending','waiting')`, conversationId, cutoff).n;
    const excludedUnprocessableCount = one(`SELECT COUNT(*) n FROM messages m
        JOIN conversations c ON c.id=m.conversation_id JOIN legacy_dispatch d ON d.message_id=m.id
        WHERE ${recentLive} AND d.status='dispatched' AND NOT (
            (json_extract(m.payload,'$.content.type')='text' AND length(json_extract(m.payload,'$.content.text'))>0)
            OR (json_extract(m.payload,'$.content.type')='audio'
                AND json_extract(m.payload,'$.content.transcriptionStatus')='completed'
                AND length(json_extract(m.payload,'$.content.transcript'))>0)
            OR (json_extract(m.payload,'$.content.type') IN ('image','video','document')
                AND length(json_extract(m.payload,'$.content.caption'))>0))`, conversationId, cutoff).n;
    const eligibleWhere = `${recentLive} AND d.status='dispatched' AND (
        (json_extract(m.payload,'$.content.type')='text' AND length(json_extract(m.payload,'$.content.text'))>0)
        OR (json_extract(m.payload,'$.content.type')='audio'
            AND json_extract(m.payload,'$.content.transcriptionStatus')='completed'
            AND length(json_extract(m.payload,'$.content.transcript'))>0)
        OR (json_extract(m.payload,'$.content.type') IN ('image','video','document')
            AND length(json_extract(m.payload,'$.content.caption'))>0))`;
    const candidateCount = unresolved ? 0 : one(`SELECT COUNT(*) n FROM messages m
        JOIN conversations c ON c.id=m.conversation_id JOIN legacy_dispatch d ON d.message_id=m.id
        WHERE ${eligibleWhere}`, conversationId, cutoff).n;
    const rows = candidateCount ? all(`SELECT m.payload,m.inbound_seq,m.ingested_at FROM messages m
        JOIN conversations c ON c.id=m.conversation_id JOIN legacy_dispatch d ON d.message_id=m.id
        WHERE ${eligibleWhere} ORDER BY length(m.inbound_seq),m.inbound_seq LIMIT 100`, conversationId, cutoff) : [];
    const candidates = rows.map(row => {
        const message = JSON.parse(row.payload);
        const text = resumeCandidateText(message);
        return { messageId: message.id, inboundSeq: row.inbound_seq, occurredAt: message.occurredAt,
            ingestedAt: row.ingested_at, contentType: message.content.type,
            preview: Array.from(text).slice(0, 240).join('') };
    });
    const pendingIds = candidates.map(item => item.messageId);
    const selectionVersion = createHash('sha256').update(stable({ conversationId,
        controlVersion: control.controlVersion, contextVersion: control.contextVersion,
        policyVersion: policy.policyVersion,
        inboundSeq: conversation.inbound_seq, handledInboundSeq: conversation.handled_inbound_seq,
        candidateCount, candidateIds: pendingIds,
        candidatePayloads: rows.map(row => createHash('sha256').update(row.payload).digest('hex')),
        excludedPendingDispatchCount, excludedUnprocessableCount, unresolved })).digest('hex');
    return { conversationId, control, policy, inboundSeq: conversation.inbound_seq,
        handledInboundSeq: conversation.handled_inbound_seq, selectionVersion, candidates,
        candidateCount, truncated: candidateCount > candidates.length,
        excludedPendingDispatchCount, excludedUnprocessableCount,
        uncertainOutboundCount: unresolved,
        automationMayBeBlocked: policy.globalMode === 'ignored_all' || policy.requiresReview
            || conversation.access_policy === 'ignored' || conversation.requires_review === 1 };
}
function pendingResumeMessages(input) {
    const snapshot = pendingResumeSnapshot(input?.conversationId);
    if (!snapshot) return null;
    return { conversationId: snapshot.conversationId, controlVersion: snapshot.control.controlVersion,
        selectionVersion: snapshot.selectionVersion, candidates: snapshot.candidates,
        candidateCount: snapshot.candidateCount, truncated: snapshot.truncated,
        excludedPendingDispatchCount: snapshot.excludedPendingDispatchCount,
        excludedUnprocessableCount: snapshot.excludedUnprocessableCount,
        uncertainOutboundCount: snapshot.uncertainOutboundCount,
        automationMayBeBlocked: snapshot.automationMayBeBlocked };
}
function shouldProcessArchivedInbound(input) {
    assertValid('Id', input?.messageId);
    const row = one(`SELECT m.inbound_seq,m.source,c.automation_mode,c.resume_after_inbound_seq,d.status
        FROM messages m JOIN conversations c ON c.id=m.conversation_id
        LEFT JOIN legacy_dispatch d ON d.message_id=m.id WHERE m.id=?`, input.messageId);
    if (!row || row.source !== 'live' || row.inbound_seq == null) return false;
    if (controlAuthority().mode !== 'sqlite' || row.automation_mode !== 'ai') return true;
    const sequence = BigInt(row.inbound_seq), resumeAfter = BigInt(row.resume_after_inbound_seq);
    return sequence > resumeAfter || row.status === 'pending';
}
function legacyResumeRouting(message, conversationId, resumeMetadata) {
    const identity = one(`SELECT a.channel,i.kind,i.exact_value AS rawId FROM conversations c
        JOIN accounts a ON a.id=c.account_id JOIN identities i ON i.id=c.canonical_id WHERE c.id=?`, conversationId);
    if (!identity) fail('PENDING_RESUME_MESSAGE_NOT_ELIGIBLE');
    const content = message.content;
    const text = resumeCandidateText(message);
    if (!text) fail('PENDING_RESUME_MESSAGE_NOT_ELIGIBLE');
    const metadata = { isFromMe: false, isAdminChannel: false, ...parseResumeMetadata(resumeMetadata) };
    if (identity.kind === 'whatsapp_jid' && identity.rawId.endsWith('@s.whatsapp.net')) {
        metadata.phoneNumber = identity.rawId.slice(0, -'@s.whatsapp.net'.length);
    } else if (identity.kind === 'whatsapp_lid') metadata.lid = identity.rawId.replace(/@lid$/, '');
    return JSON.stringify({ channel: identity.channel, remoteId: `${identity.channel}:${identity.rawId}`,
        rawId: identity.rawId, isAudio: content.type === 'audio', metadata });
}
function releaseControl(input) {
    assertValid('Id', input?.conversationId); assertValid('Id', input?.actorId);
    assertValid('Version', input?.expectedVersion);
    const resumePolicy = input.resumePolicy ?? 'future_only';
    if (!['future_only','process_pending'].includes(resumePolicy) || typeof input.overrideOwner !== 'boolean') fail('INVALID_RELEASE_REQUEST');
    const selectedIds = input.pendingInboundIds ?? [];
    if (!Array.isArray(selectedIds) || selectedIds.length > 100 || new Set(selectedIds).size !== selectedIds.length
        || selectedIds.some(id => typeof id !== 'string')) fail('INVALID_PENDING_RESUME_SELECTION');
    if (resumePolicy === 'process_pending') {
        if (!selectedIds.length || typeof input.selectionVersion !== 'string' || !/^[0-9a-f]{64}$/.test(input.selectionVersion)) {
            fail('INVALID_PENDING_RESUME_SELECTION');
        }
    } else if (selectedIds.length || input.selectionVersion != null) fail('INVALID_PENDING_RESUME_SELECTION');

    const row = one('SELECT * FROM conversations WHERE id=?', input.conversationId);
    if (!row) return { status: 'missing' };
    const current = controlStateFromRow(row);
    if (input.expectedVersion !== current.controlVersion) return { status: 'conflict', control: current };
    if (current.ownerId && current.ownerId !== input.actorId && !input.overrideOwner) return { status: 'owner_conflict', control: current };
    if (current.automationMode !== 'human' || current.status !== 'confirmed'
        || (resumePolicy === 'process_pending' && current.lifecycle !== 'open')) {
        return { status: 'resume_unavailable', control: current };
    }
    if (resumePolicy === 'process_pending') {
        const selection = pendingResumeSnapshot(input.conversationId);
        if (selection.selectionVersion !== input.selectionVersion) return { status: 'selection_stale', control: current };
        if (selection.uncertainOutboundCount) return { status: 'resume_unavailable', control: current };
        const allowed = new Set(selection.candidates.map(item => item.messageId));
        if (selectedIds.some(id => !allowed.has(id))) return { status: 'message_not_eligible', control: current };
    }
    const changed = writeControlState({ conversationId: input.conversationId, actorId: input.actorId,
        expectedVersion: input.expectedVersion, state: { ...current, automationMode: 'ai', ownerId: null,
            status: 'confirmed', takenAt: null, handoffReason: null } });
    if (changed.status !== 'updated') return changed;
    const inboundSeq = row.inbound_seq;
    run('UPDATE conversations SET resume_after_inbound_seq=? WHERE id=?', inboundSeq, input.conversationId);
    run(`UPDATE legacy_dispatch SET status='skipped',payload='{}',resume_metadata=NULL
        WHERE status IN ('pending','waiting') AND message_id IN (
            SELECT id FROM messages WHERE conversation_id=? AND inbound_seq IS NOT NULL
                AND (length(inbound_seq)<length(?) OR (length(inbound_seq)=length(?) AND inbound_seq<=?)))`,
    input.conversationId, inboundSeq, inboundSeq, inboundSeq);
    const resumedMessageIds = [];
    for (const messageId of selectedIds) {
        const messageRow = one(`SELECT m.payload,d.resume_metadata FROM messages m
            JOIN legacy_dispatch d ON d.message_id=m.id WHERE m.id=? AND m.conversation_id=?`,
        messageId, input.conversationId);
        if (!messageRow) fail('PENDING_RESUME_MESSAGE_NOT_ELIGIBLE');
        const payload = legacyResumeRouting(JSON.parse(messageRow.payload), input.conversationId, messageRow.resume_metadata);
        const scheduled = run(`UPDATE legacy_dispatch SET status='pending',payload=?,attempts=0,last_error=NULL,dispatched_at=NULL
            WHERE message_id=? AND status='dispatched'`, payload, messageId);
        if (scheduled.changes !== 1) fail('PENDING_RESUME_MESSAGE_NOT_ELIGIBLE');
        resumedMessageIds.push(messageId);
    }
    return { status: 'updated', control: changed.control, event: changed.event, resumedMessageIds };
}
function clearAIContext(input) {
    assertValid('Id', input?.conversationId);
    assertValid('Id', input?.actorId);
    assertValid('Version', input?.expectedContextVersion);
    const row = one('SELECT * FROM conversations WHERE id=?', input.conversationId);
    if (!row) return { status: 'missing' };
    const current = controlStateFromRow(row);
    if (input.expectedContextVersion !== current.contextVersion) return { status: 'conflict', control: current };
    const boundary = one(`SELECT archive_seq,id FROM messages WHERE conversation_id=?
        ORDER BY length(archive_seq) DESC,archive_seq DESC LIMIT 1`, input.conversationId);
    const contextVersion = String(BigInt(current.contextVersion) + 1n);
    const aggregateVersion = String(BigInt(row.aggregate_version) + 1n);
    const now = new Date().toISOString();
    run(`UPDATE conversations SET context_version=?,context_through_seq=?,aggregate_version=?
        WHERE id=? AND context_version=?`, contextVersion, boundary?.archive_seq ?? one('SELECT value FROM message_sequence WHERE id=1').value,
    aggregateVersion, input.conversationId, current.contextVersion);
    const cursor = snapshot();
    cursor.seq = String(BigInt(cursor.seq) + 1n);
    const event = assertValid('Event', { schemaVersion: 1, cursor, type: 'conversation.updated', occurredAt: now,
        data: { conversationId: input.conversationId, aggregateVersion } });
    run('INSERT INTO events(seq,conversation_id,message_id,created_at,actor_id,payload) VALUES(?,?,?,?,?,?)',
        cursor.seq, input.conversationId, null, now, input.actorId, JSON.stringify(event));
    run('UPDATE archive_meta SET seq=? WHERE id=1', cursor.seq);
    pruneRetainedEvents();
    return { status: 'updated', contextVersion, throughMessageId: boundary?.id ?? null, event };
}
function writeControlState(input) {
    assertValid('Id', input?.conversationId);
    assertValid('Id', input?.actorId);
    assertValid('Version', input?.expectedVersion);
    if (!input.state || typeof input.state !== 'object' || Array.isArray(input.state)) fail('INVALID_CONTROL_STATE');
    const row = one('SELECT * FROM conversations WHERE id=?', input.conversationId);
    if (!row) return { status: 'missing' };
    const current = controlStateFromRow(row);
    if (input.expectedVersion !== current.controlVersion) return { status: 'conflict', control: current };
    const nextState = input.state;
    if (current.automationMode === 'human'
        && (nextState.automationMode !== 'human' || nextState.lifecycle !== 'open' || nextState.ownerId !== current.ownerId)
        && one("SELECT id FROM outbound_intents WHERE conversation_id=? AND source='human' AND state='sending' LIMIT 1", input.conversationId)) {
        return { status: 'human_send_in_flight', control: current };
    }
    const nextVersion = String(BigInt(current.controlVersion) + 1n);
    const state = { ...input.state };
    for (const key of ['profileKey','requiresReview','reviewReasons']) {
        if (state[key] === undefined) state[key] = current[key];
    }
    const profileChanged = state.profileKey !== current.profileKey;
    const next = { ...state, controlVersion: nextVersion,
        contextVersion: profileChanged ? String(BigInt(current.contextVersion) + 1n) : current.contextVersion };
    assertValid('ConversationControl', next);
    const keys = ['accessPolicy','automationMode','lifecycle','ownerId','status','takenAt','handoffReason',
        'profileKey','requiresReview','reviewReasons'];
    if (keys.every(key => Array.isArray(next[key]) && Array.isArray(current[key])
        ? next[key].length === current[key].length && next[key].every((value, index) => value === current[key][index])
        : next[key] === current[key])) return { status: 'unchanged', control: current };
    const aggregate = String(BigInt(row.aggregate_version) + 1n);
    const now = new Date().toISOString();
    run(`UPDATE conversations SET access_policy=?,automation_mode=?,lifecycle=?,owner_id=?,control_version=?,context_version=?,
        control_status=?,taken_at=?,handoff_reason=?,profile_key=?,requires_review=?,control_review_reason=?,aggregate_version=? WHERE id=? AND control_version=?`,
    next.accessPolicy, next.automationMode, next.lifecycle, next.ownerId, next.controlVersion,
    next.contextVersion, next.status, next.takenAt, next.handoffReason, next.profileKey,
    next.requiresReview ? 1 : 0, next.reviewReasons.length ? [...new Set(next.reviewReasons)].sort().join(',') : null,
    aggregate, input.conversationId, current.controlVersion);
    const cursor = snapshot();
    cursor.seq = String(BigInt(cursor.seq) + 1n);
    const event = assertValid('Event', { schemaVersion: 1, cursor, type: 'control.changed', occurredAt: now,
        data: { conversationId: input.conversationId, aggregateVersion: aggregate, controlVersion: nextVersion } });
    run('INSERT INTO events(seq,conversation_id,message_id,created_at,actor_id,payload) VALUES(?,?,?,?,?,?)',
        cursor.seq, input.conversationId, null, now, input.actorId, JSON.stringify(event));
    run('UPDATE archive_meta SET seq=? WHERE id=1', cursor.seq);
    pruneRetainedEvents();
    return { status: 'updated', control: next, event };
}
function controlPolicy() {
    const row = one('SELECT * FROM control_policy WHERE id=1');
    return { globalMode: row.global_mode, globalProfileKey: row.global_profile_key,
        policyVersion: row.policy_version, requiresReview: row.requires_review === 1, reviewReason: row.review_reason };
}
function outboundIntentFromRow(row) {
    if (!row) return null;
    return { id: row.id, idempotencyKey: row.idempotency_key, requestFingerprint: row.request_fingerprint,
        accountId: row.account_id, conversationId: row.conversation_id, channel: row.channel,
        destination: row.destination, actorId: row.actor_id, source: row.source, payload: JSON.parse(row.payload),
        resultExpired: row.redacted_at != null, redactedAt: row.redacted_at,
        controlSnapshot: row.control_snapshot ? JSON.parse(row.control_snapshot) : null,
        policy: row.policy ? JSON.parse(row.policy) : null, state: row.state,
        providerMessageId: row.provider_message_id, providerResult: row.provider_result ? JSON.parse(row.provider_result) : null,
        errorCode: row.error_code, reconciliationNote: row.reconciliation_note, reconciledBy: row.reconciled_by,
        reconciledAt: row.reconciled_at, createdAt: row.created_at, updatedAt: row.updated_at,
        sendingAt: row.sending_at, completedAt: row.completed_at };
}
function outboundIntent(idempotencyKey) {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.length || idempotencyKey.length > 256) fail('INVALID_IDEMPOTENCY_KEY');
    return outboundIntentFromRow(one('SELECT * FROM outbound_intents WHERE idempotency_key=?', idempotencyKey));
}
function outboundIntentMatchesPayload(input) {
    if (!input || typeof input.idempotencyKey !== 'string' || !input.idempotencyKey.length || input.idempotencyKey.length > 256) {
        fail('INVALID_IDEMPOTENCY_KEY');
    }
    if (!input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) fail('INVALID_OUTBOUND_PAYLOAD');
    const row = one('SELECT payload_fingerprint FROM outbound_intents WHERE idempotency_key=?', input.idempotencyKey);
    if (!row) return null;
    const fingerprint = createHash('sha256').update(stable(input.payload)).digest('hex');
    return row.payload_fingerprint === fingerprint;
}
function outboundIntents(input = {}) {
    if (input.conversationId != null) assertValid('Id', input.conversationId);
    if (input.state != null && !['intent','sending','accepted','rejected','delivery_unknown'].includes(input.state)) fail('INVALID_OUTBOUND_STATE');
    const sources = input.sources == null ? null : [...new Set(input.sources)];
    if (sources && (!sources.length || sources.length > 6
        || sources.some(source => !['human','ai','notice','campaign','command','system'].includes(source)))) {
        fail('INVALID_OUTBOUND_SOURCE');
    }
    const limit = input.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail('INVALID_LIMIT');
    const clauses = [], params = [];
    if (input.conversationId) { clauses.push('conversation_id=?'); params.push(input.conversationId); }
    if (input.state) { clauses.push('state=?'); params.push(input.state); }
    if (sources) { clauses.push(`source IN (${sources.map(() => '?').join(',')})`); params.push(...sources); }
    if (input.after) {
        assertValid('Timestamp', input.after.createdAt); assertValid('Id', input.after.id);
        clauses.push('(created_at>? OR (created_at=? AND id>?))');
        params.push(input.after.createdAt, input.after.createdAt, input.after.id);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return all(`SELECT * FROM outbound_intents ${where} ORDER BY created_at,id LIMIT ?`, ...params, limit).map(outboundIntentFromRow);
}
function assistantToolInvocationFromRow(row) {
    if (!row) return null;
    return { invocationKey: row.invocation_key, requestFingerprint: row.request_fingerprint,
        resultFingerprint: row.result_fingerprint, actorId: row.actor_id, conversationId: row.conversation_id,
        toolName: row.tool_name, effect: row.effect, status: row.status, attemptCount: row.attempt_count,
        createdAt: row.created_at, updatedAt: row.updated_at };
}
function assistantToolInvocation(invocationKey) {
    if (typeof invocationKey !== 'string' || !/^[a-f0-9]{64}$/.test(invocationKey)) fail('INVALID_TOOL_INVOCATION_KEY');
    return assistantToolInvocationFromRow(one('SELECT * FROM assistant_tool_invocations WHERE invocation_key=?', invocationKey));
}
function assistantToolInvocations(input = {}) {
    if (input.conversationId != null) assertValid('Id', input.conversationId);
    const limit = input.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail('INVALID_LIMIT');
    return all(`SELECT * FROM assistant_tool_invocations ${input.conversationId ? 'WHERE conversation_id=?' : ''}
        ORDER BY created_at,invocation_key LIMIT ?`, ...(input.conversationId ? [input.conversationId, limit] : [limit]))
        .map(assistantToolInvocationFromRow);
}
function recordAssistantToolInvocation(input) {
    assertValid('AssistantToolAuditRecord', input);
    if (input.attemptCount !== 1) fail('INVALID_TOOL_ATTEMPT_COUNT');
    const prior = one('SELECT * FROM assistant_tool_invocations WHERE invocation_key=?', input.invocationKey);
    if (prior) {
        if (prior.request_fingerprint !== input.requestFingerprint || prior.actor_id !== input.actorId
            || prior.conversation_id !== input.conversationId || prior.tool_name !== input.toolName
            || prior.effect !== input.effect) fail('TOOL_IDEMPOTENCY_KEY_REUSED');
        run(`UPDATE assistant_tool_invocations SET result_fingerprint=?,status=?,attempt_count=attempt_count+1,updated_at=?
            WHERE invocation_key=?`, input.resultFingerprint, input.status, input.updatedAt, input.invocationKey);
        return { status: 'existing', invocation: assistantToolInvocation(input.invocationKey) };
    }
    run(`INSERT INTO assistant_tool_invocations(invocation_key,request_fingerprint,result_fingerprint,actor_id,
        conversation_id,tool_name,effect,status,attempt_count,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    input.invocationKey, input.requestFingerprint, input.resultFingerprint, input.actorId, input.conversationId,
    input.toolName, input.effect, input.status, input.attemptCount, input.createdAt, input.updatedAt);
    return { status: 'created', invocation: assistantToolInvocation(input.invocationKey) };
}
function aiContext(input) {
    assertValid('Id', input?.conversationId);
    if (input.expectedContextVersion !== undefined) assertValid('Version', input.expectedContextVersion);
    const conversation = one(`SELECT context_version,context_through_seq
        FROM conversations WHERE id=?`, input.conversationId);
    if (!conversation) return null;
    if (input.expectedContextVersion && input.expectedContextVersion !== conversation.context_version) fail('AI_CONTEXT_VERSION_STALE');
    const limit = input.limit ?? 300;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail('INVALID_LIMIT');
    const exclusions = input.excludeMessageIds ?? [];
    if (!Array.isArray(exclusions) || exclusions.length > 200) fail('INVALID_AI_CONTEXT_EXCLUSIONS');
    exclusions.forEach(id => assertValid('Id', id));
    let through;
    if (input.throughMessageId !== undefined && input.throughMessageId !== null) {
        assertValid('Id', input.throughMessageId);
        through = one('SELECT id,archive_seq FROM messages WHERE id=? AND conversation_id=?',
            input.throughMessageId, input.conversationId);
        if (!through) fail('AI_CONTEXT_ANCHOR_MISSING');
    } else {
        through = one(`SELECT id,archive_seq FROM messages WHERE conversation_id=?
            ORDER BY length(archive_seq) DESC,archive_seq DESC LIMIT 1`, input.conversationId);
    }
    if (!through) return { conversationId: input.conversationId, contextVersion: conversation.context_version,
        throughMessageId: null, messages: [] };
    const boundary = conversation.context_through_seq;
    const rows = all(`SELECT payload FROM messages WHERE conversation_id=?
        AND (length(archive_seq)>length(?) OR (length(archive_seq)=length(?) AND archive_seq>?))
        AND (length(archive_seq)<length(?) OR (length(archive_seq)=length(?) AND archive_seq<=?))
        ORDER BY length(archive_seq) DESC,archive_seq DESC LIMIT ?`,
    input.conversationId, boundary, boundary, boundary, through.archive_seq, through.archive_seq, through.archive_seq, limit).reverse();
    const messages = rows.map(row => JSON.parse(row.payload));
    const providerIds = [...new Set(messages.map(message => message.providerMessageId).filter(Boolean))];
    const outbound = new Map();
    if (providerIds.length) {
        const placeholders = providerIds.map(() => '?').join(',');
        for (const intent of all(`SELECT provider_message_id,source,state,control_snapshot,policy FROM outbound_intents
            WHERE conversation_id=? AND provider_message_id IN (${placeholders})`, input.conversationId, ...providerIds)) {
            outbound.set(intent.provider_message_id, { source: intent.source, state: intent.state,
                controlSnapshot: intent.control_snapshot ? JSON.parse(intent.control_snapshot) : null,
                policy: intent.policy ? JSON.parse(intent.policy) : null });
        }
    }
    const excluded = new Set(exclusions);
    const contextual = [];
    for (const message of messages) {
        if (excluded.has(message.id)) continue;
        if (message.direction === 'outbound' && message.authorKind === 'external_self') {
            const intent = outbound.get(message.providerMessageId);
            // Only durable provider acceptance proves an outbound author. An
            // ambiguous echo stays in the archive but cannot become AI context.
            if (!intent || intent.state !== 'accepted') continue;
            if (input.excludeGenerationId && intent.policy?.generationId === input.excludeGenerationId) continue;
            if (intent.source === 'ai') {
                if (intent.controlSnapshot?.contextVersion !== conversation.context_version) continue;
                message.authorKind = 'ai';
            } else if (intent.source === 'human') message.authorKind = 'operator';
        }
        contextual.push(message);
    }
    return { conversationId: input.conversationId, contextVersion: conversation.context_version,
        throughMessageId: through.id, messages: contextual };
}
function normalizeOutboundPolicy(input) {
    if (input.policy == null) return null;
    if (!input.policy || typeof input.policy !== 'object' || Array.isArray(input.policy)) fail('INVALID_OUTBOUND_POLICY');
    const policy = JSON.parse(stable(input.policy));
    if (policy.handledMessageIds !== undefined) {
        if (input.source !== 'ai' || !Array.isArray(policy.handledMessageIds)
            || !policy.handledMessageIds.length || policy.handledMessageIds.length > 200
            || !input.conversationId) fail('INVALID_HANDLED_MESSAGE_IDS');
        let through = 0n;
        for (const messageId of new Set(policy.handledMessageIds)) {
            assertValid('Id', messageId);
            const message = one(`SELECT inbound_seq,source,payload FROM messages WHERE id=? AND conversation_id=?`,
                messageId, input.conversationId);
            if (!message || message.source !== 'live' || message.inbound_seq == null
                || JSON.parse(message.payload).direction !== 'inbound') fail('INVALID_HANDLED_MESSAGE_IDS');
            if (BigInt(message.inbound_seq) > through) through = BigInt(message.inbound_seq);
        }
        if (new Set(policy.handledMessageIds).size !== policy.handledMessageIds.length) fail('INVALID_HANDLED_MESSAGE_IDS');
        delete policy.handledMessageIds;
        policy.handledThroughInboundSeq = String(through);
    }
    if (policy.handledThroughInboundSeq !== undefined) {
        if (!['ai','human'].includes(input.source) || !input.conversationId) fail('INVALID_HANDLED_SEQUENCE');
        assertValid('Sequence', policy.handledThroughInboundSeq);
        const conversation = one('SELECT inbound_seq FROM conversations WHERE id=?', input.conversationId);
        if (!conversation || BigInt(policy.handledThroughInboundSeq) > BigInt(conversation.inbound_seq)) fail('INVALID_HANDLED_SEQUENCE');
    }
    return policy;
}
function markInboundHandled(intent) {
    const through = intent.policy?.handledThroughInboundSeq;
    if (through === undefined || !intent.conversationId) return;
    const row = one('SELECT inbound_seq,handled_inbound_seq FROM conversations WHERE id=?', intent.conversationId);
    if (!row || BigInt(through) > BigInt(row.inbound_seq)) fail('INVALID_HANDLED_SEQUENCE');
    if (BigInt(through) > BigInt(row.handled_inbound_seq)) {
        run('UPDATE conversations SET handled_inbound_seq=? WHERE id=?', through, intent.conversationId);
    }
}
function beginOutboundIntent(input) {
    if (!input || !['whatsapp','telegram'].includes(input.channel)) fail('INVALID_OUTBOUND_CHANNEL');
    if (typeof input.idempotencyKey !== 'string' || !input.idempotencyKey.length || input.idempotencyKey.length > 256) fail('INVALID_IDEMPOTENCY_KEY');
    if (typeof input.destination !== 'string' || !input.destination.length || input.destination.length > 512) fail('INVALID_OUTBOUND_DESTINATION');
    if (!['human','ai','notice','campaign','command','system'].includes(input.source)) fail('INVALID_OUTBOUND_SOURCE');
    assertValid('Id', input.actorId);
    if (input.accountId != null) {
        assertValid('Id', input.accountId);
        if (!one('SELECT id FROM accounts WHERE id=? AND channel=?', input.accountId, input.channel)) fail('OUTBOUND_ACCOUNT_MISMATCH');
    }
    if (input.conversationId != null) {
        assertValid('Id', input.conversationId);
        if (!one('SELECT id FROM conversations WHERE id=?', input.conversationId)) fail('OUTBOUND_CONVERSATION_MISSING');
    }
    if (!input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) fail('INVALID_OUTBOUND_PAYLOAD');
    const payload = stable(input.payload);
    const controlSnapshot = input.controlSnapshot == null ? null : stable(input.controlSnapshot);
    const normalizedPolicy = normalizeOutboundPolicy(input);
    const policy = normalizedPolicy == null ? null : stable(normalizedPolicy);
    if (Buffer.byteLength(payload) > 8 * 1024 * 1024 || (controlSnapshot && Buffer.byteLength(controlSnapshot) > 4096)
        || (policy && Buffer.byteLength(policy) > 4096)) fail('OUTBOUND_PAYLOAD_TOO_LARGE');
    if (input.controlSnapshot != null) {
        if (!input.controlSnapshot || typeof input.controlSnapshot !== 'object' || Array.isArray(input.controlSnapshot)) fail('INVALID_CONTROL_SNAPSHOT');
        assertValid('Id', input.controlSnapshot.conversationId); assertValid('Version', input.controlSnapshot.controlVersion);
        assertValid('Version', input.controlSnapshot.contextVersion); assertValid('Version', input.controlSnapshot.policyVersion);
        if (input.conversationId && input.conversationId !== input.controlSnapshot.conversationId) fail('OUTBOUND_CONVERSATION_MISMATCH');
    }
    const fingerprint = createHash('sha256').update(stable({ accountId: input.accountId ?? null,
        actorId: input.actorId, channel: input.channel, controlSnapshot: input.controlSnapshot ?? null,
        conversationId: input.conversationId ?? null, destination: input.destination, payload: input.payload,
        policy: normalizedPolicy ?? null, source: input.source })).digest('hex');
    const payloadFingerprint = createHash('sha256').update(payload).digest('hex');
    const prior = one('SELECT * FROM outbound_intents WHERE idempotency_key=?', input.idempotencyKey);
    if (prior) {
        if (prior.request_fingerprint !== fingerprint) fail('OUTBOUND_IDEMPOTENCY_CONFLICT');
        return { status: 'existing', intent: outboundIntentFromRow(prior) };
    }
    const now = new Date().toISOString(), id = randomUUID();
    run(`INSERT INTO outbound_intents(id,idempotency_key,request_fingerprint,account_id,conversation_id,channel,destination,
        actor_id,source,payload,payload_fingerprint,control_snapshot,policy,state,provider_message_id,provider_result,error_code,
        reconciliation_note,reconciled_by,reconciled_at,created_at,updated_at,sending_at,completed_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'intent',NULL,NULL,NULL,NULL,NULL,NULL,?,?,NULL,NULL)`,
    id, input.idempotencyKey, fingerprint, input.accountId ?? null, input.conversationId ?? input.controlSnapshot?.conversationId ?? null,
    input.channel, input.destination, input.actorId, input.source, payload, payloadFingerprint, controlSnapshot, policy, now, now);
    return { status: 'created', intent: outboundIntent(input.idempotencyKey) };
}
function claimOutboundIntent(input) {
    const current = outboundIntent(input?.idempotencyKey);
    if (!current) fail('OUTBOUND_INTENT_MISSING');
    if (current.state !== 'intent') return { status: current.state, intent: current };
    if (Date.parse(current.createdAt) < Date.now() - OUTBOUND_INTENT_MAX_AGE_MS) {
        const now = new Date().toISOString();
        run(`UPDATE outbound_intents SET state='rejected',error_code='OUTBOUND_INTENT_EXPIRED',updated_at=?,completed_at=?
            WHERE idempotency_key=? AND state='intent'`, now, now, input.idempotencyKey);
        const expired = outboundIntent(input.idempotencyKey);
        return { status: 'rejected', errorCode: 'OUTBOUND_INTENT_EXPIRED', intent: expired };
    }
    if (current.source === 'ai') {
        const authority = controlAuthority();
        const adminSelfIntent = current.policy?.scope === 'admin_self_chat' && !current.controlSnapshot;
        if (authority.mode === 'sqlite' && !adminSelfIntent) {
            const expected = current.controlSnapshot;
            const control = current.conversationId ? controlState(current.conversationId) : null;
            const policy = controlPolicy();
            const eligible = control && !control.requiresReview && !policy.requiresReview && control.lifecycle === 'open'
                && control.status === 'confirmed' && control.automationMode === 'ai'
                && (control.accessPolicy === 'allowed' || (control.accessPolicy === 'neutral' && policy.globalMode === 'allowed_all'));
            if (!authority.serviceReady || !expected || expected.conversationId !== current.conversationId
                || expected.controlVersion !== control?.controlVersion || expected.contextVersion !== control?.contextVersion
                || expected.policyVersion !== policy.policyVersion || !eligible) {
                const now = new Date().toISOString();
                run("UPDATE outbound_intents SET state='rejected',error_code='OUTBOUND_CONTROL_STALE',updated_at=?,completed_at=? WHERE idempotency_key=? AND state='intent'",
                    now, now, input.idempotencyKey);
                return { status: 'rejected', errorCode: 'OUTBOUND_CONTROL_STALE', intent: outboundIntent(input.idempotencyKey) };
            }
        }
    }
    if (current.source === 'human') {
        const authority = controlAuthority();
        const expected = current.controlSnapshot;
        const control = current.conversationId ? controlState(current.conversationId) : null;
        const policy = controlPolicy();
        const ownerAllowed = Boolean(control?.ownerId && control.ownerId === current.actorId);
        const eligible = control && !control.requiresReview && !policy.requiresReview && control.lifecycle === 'open'
            && control.status === 'confirmed' && control.automationMode === 'human' && control.accessPolicy !== 'ignored'
            && ownerAllowed;
        let rejection = null;
        if (control && !ownerAllowed) rejection = 'OUTBOUND_CONTROL_OWNER_CONFLICT';
        else if (!authority.serviceReady || authority.mode !== 'sqlite' || !expected
            || expected.conversationId !== current.conversationId || expected.controlVersion !== control?.controlVersion
            || expected.contextVersion !== control?.contextVersion || expected.policyVersion !== policy.policyVersion || !eligible) {
            rejection = 'OUTBOUND_CONTROL_STALE';
        }
        if (rejection) {
            const now = new Date().toISOString();
            run("UPDATE outbound_intents SET state='rejected',error_code=?,updated_at=?,completed_at=? WHERE idempotency_key=? AND state='intent'",
                rejection, now, now, input.idempotencyKey);
            return { status: 'rejected', errorCode: rejection, intent: outboundIntent(input.idempotencyKey) };
        }
    }
    const now = new Date().toISOString();
    const changed = run("UPDATE outbound_intents SET state='sending',updated_at=?,sending_at=? WHERE idempotency_key=? AND state='intent'",
        now, now, input.idempotencyKey).changes;
    return changed ? { status: 'claimed', intent: outboundIntent(input.idempotencyKey) }
        : { status: outboundIntent(input.idempotencyKey)?.state || 'missing', intent: outboundIntent(input.idempotencyKey) };
}
function finishOutboundIntent(input) {
    if (!input || typeof input.idempotencyKey !== 'string') fail('INVALID_IDEMPOTENCY_KEY');
    if (!['accepted','rejected','delivery_unknown'].includes(input.state)) fail('INVALID_OUTBOUND_STATE');
    const row = one('SELECT * FROM outbound_intents WHERE idempotency_key=?', input.idempotencyKey);
    if (!row) fail('OUTBOUND_INTENT_MISSING');
    if (row.state !== 'sending') {
        if (row.state === input.state) return outboundIntentFromRow(row);
        fail('OUTBOUND_STATE_CONFLICT');
    }
    const providerResult = input.providerResult == null ? null : stable(input.providerResult);
    if (providerResult && Buffer.byteLength(providerResult) > 64 * 1024) fail('OUTBOUND_RESULT_TOO_LARGE');
    const providerMessageId = input.providerMessageId == null ? null : String(input.providerMessageId);
    if (providerMessageId && providerMessageId.length > 256) fail('INVALID_PROVIDER_MESSAGE_ID');
    const errorCode = input.errorCode == null ? null : String(input.errorCode).slice(0, 80);
    const now = new Date().toISOString();
    run(`UPDATE outbound_intents SET state=?,provider_message_id=?,provider_result=?,error_code=?,updated_at=?,completed_at=? WHERE id=? AND state='sending'`,
        input.state, providerMessageId, providerResult, errorCode, now, now, row.id);
    const updated = outboundIntentFromRow(one('SELECT * FROM outbound_intents WHERE id=?', row.id));
    if (input.state === 'accepted' && updated.source === 'human') materializeHumanOutbound(updated, providerMessageId, now);
    if (input.state === 'accepted' && ['human','ai'].includes(updated.source)) markInboundHandled(updated);
    return updated;
}
function materializeHumanOutbound(intent, providerMessageId, now) {
    const clientMessageId = intent.policy?.clientMessageId;
    if (!providerMessageId || typeof clientMessageId !== 'string') fail('OUTBOUND_MESSAGE_CORRELATION_REQUIRED');
    assertValid('Id', clientMessageId);
    materializeConversationOutbound(intent, providerMessageId, now, 'operator', 'panel', clientMessageId);
}
function materializeAutomationOutbound(intent, providerMessageId, now) {
    materializeConversationOutbound(intent, providerMessageId, now, 'ai', 'automation', null);
}
function materializeConversationOutbound(intent, providerMessageId, now, authorKind, source, clientMessageId) {
    assertValid('ProviderMessageId', providerMessageId);
    const kind = intent.channel === 'telegram' ? 'telegram_chat_id'
        : intent.destination.endsWith('@lid') ? 'whatsapp_lid' : 'whatsapp_jid';
    const identityKey = { accountId: intent.accountId, channel: intent.channel, kind, exactValue: intent.destination };
    const identity = lookup(identityKey);
    if (!identity || identity.conversation_id !== intent.conversationId) fail('OUTBOUND_IDENTITY_MISMATCH');
    const fingerprint = one('SELECT message_id FROM fingerprints WHERE account_id=? AND canonical_id=? AND provider_id=?',
        intent.accountId, identity.canonical_id, providerMessageId);
    if (fingerprint) {
        const stored = one('SELECT payload FROM messages WHERE id=? AND conversation_id=?', fingerprint.message_id, intent.conversationId);
        if (!stored) fail('OUTBOUND_ARCHIVE_RECONCILIATION_FAILED');
        const message = JSON.parse(stored.payload);
        const text = intent.payload?.text;
        if (message.direction !== 'outbound' || message.content?.type !== 'text' || message.content.text !== text) {
            fail('OUTBOUND_ARCHIVE_RECONCILIATION_FAILED');
        }
        const next = { ...message, clientMessageId, authorKind, actorId: intent.actorId, source };
        assertValid('Message', next);
        if (JSON.stringify(next) !== JSON.stringify(message)) {
            const conversation = one('SELECT aggregate_version FROM conversations WHERE id=?', intent.conversationId);
            const aggregate = String(BigInt(conversation.aggregate_version) + 1n);
            run('UPDATE messages SET source=?,payload=? WHERE id=?', next.source, JSON.stringify(next), next.id);
            run('UPDATE conversations SET aggregate_version=? WHERE id=?', aggregate, intent.conversationId);
            appendMessageEvent(next, aggregate, 'message.updated', now);
        }
        return;
    }
    if (typeof intent.payload?.text !== 'string') fail('OUTBOUND_ARCHIVE_RECONCILIATION_FAILED');
    const result = ingest({ identity: identityKey, providerMessageId, source, direction: 'outbound',
        authorKind, actorId: intent.actorId, clientMessageId, occurredAt: now,
        content: { type: 'text', text: intent.payload.text } });
    if (result.status === 'quarantined') fail('OUTBOUND_ARCHIVE_RECONCILIATION_FAILED');
}
function reconcileOutboundIntent(input) {
    if (!input || typeof input.idempotencyKey !== 'string') fail('INVALID_IDEMPOTENCY_KEY');
    return reconcileOutboundIntentRow(one('SELECT * FROM outbound_intents WHERE idempotency_key=?', input.idempotencyKey), input);
}
function reconcileConversationOutboundIntent(input) {
    assertValid('Id', input?.conversationId); assertValid('Id', input?.intentId);
    const row = one('SELECT * FROM outbound_intents WHERE id=? AND conversation_id=?', input.intentId, input.conversationId);
    if (row && !['human','ai'].includes(row.source)) fail('OUTBOUND_INTENT_NOT_RECONCILABLE');
    return reconcileOutboundIntentRow(row, { ...input, idempotencyKey: row?.idempotency_key }, true);
}
function reconcileOutboundIntentRow(row, input, requireConversation = false) {
    assertValid('Id', input.actorId);
    if (!['accepted','rejected'].includes(input.state)) fail('INVALID_RECONCILIATION_STATE');
    if (typeof input.note !== 'string' || !input.note.trim() || input.note.length > 500) fail('RECONCILIATION_NOTE_REQUIRED');
    if (!row) fail('OUTBOUND_INTENT_MISSING');
    if (row.state !== 'delivery_unknown') {
        if (row.state === input.state) {
            if (requireConversation && !row.reconciled_at) fail('OUTBOUND_RECONCILIATION_CONFLICT');
            if (input.state === 'accepted' && input.providerMessageId != null
                && row.provider_message_id !== input.providerMessageId) fail('OUTBOUND_RECONCILIATION_CONFLICT');
            return { status: 'existing', intent: outboundIntentFromRow(row) };
        }
        fail('OUTBOUND_RECONCILIATION_CONFLICT');
    }
    if (requireConversation && (!row.conversation_id || !['human','ai'].includes(row.source))) {
        fail('OUTBOUND_INTENT_NOT_RECONCILABLE');
    }
    if (requireConversation && input.state === 'rejected' && input.providerMessageId != null) {
        fail('INVALID_RECONCILIATION_PROVIDER_ID');
    }
    const now = new Date().toISOString();
    const original = outboundIntentFromRow(row);
    const providerMessageId = input.providerMessageId ?? null;
    if (input.state === 'accepted' && original.conversationId && ['human','ai'].includes(original.source)) {
        if (!providerMessageId) fail('OUTBOUND_MESSAGE_CORRELATION_REQUIRED');
        assertValid('ProviderMessageId', providerMessageId);
        if (!original.resultExpired) {
            if (original.source === 'human') materializeHumanOutbound(original, providerMessageId, now);
            else materializeAutomationOutbound(original, providerMessageId, now);
        }
    }
    run(`UPDATE outbound_intents SET state=?,provider_message_id=?,error_code=NULL,reconciliation_note=?,reconciled_by=?,
        reconciled_at=?,updated_at=?,completed_at=? WHERE id=? AND state='delivery_unknown'`,
        input.state, providerMessageId,
        input.note.trim(), input.actorId, now, now, now, row.id);
    const intent = outboundIntentFromRow(one('SELECT * FROM outbound_intents WHERE id=?', row.id));
    if (input.state === 'accepted' && ['human','ai'].includes(intent.source)) markInboundHandled(intent);
    return { status: 'reconciled', intent };
}
function writeControlPolicy(input) {
    assertValid('Id', input?.actorId);
    assertValid('Version', input?.expectedVersion);
    if (!['allowed_all','ignored_all'].includes(input?.globalMode)) fail('INVALID_GLOBAL_MODE');
    const profile = input.globalProfileKey ?? null;
    if (profile !== null && (typeof profile !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(profile))) fail('INVALID_GLOBAL_PROFILE');
    const current = controlPolicy();
    if (input.expectedVersion !== current.policyVersion) return { status: 'conflict', policy: current };
    if (input.globalMode === current.globalMode && profile === current.globalProfileKey && !current.requiresReview) {
        return { status: 'unchanged', policy: current };
    }
    const policyVersion = String(BigInt(current.policyVersion) + 1n);
    const now = new Date().toISOString();
    run('UPDATE control_policy SET global_mode=?,global_profile_key=?,policy_version=?,requires_review=0,review_reason=NULL WHERE id=1',
        input.globalMode, profile, policyVersion);
    const cursor = snapshot();
    cursor.seq = String(BigInt(cursor.seq) + 1n);
    const event = assertValid('Event', { schemaVersion: 1, cursor, type: 'policy.updated', occurredAt: now,
        data: { policyVersion } });
    run('INSERT INTO events(seq,conversation_id,message_id,created_at,actor_id,payload) VALUES(?,?,NULL,?,?,?)',
        cursor.seq, null, now, input.actorId, JSON.stringify(event));
    run('UPDATE archive_meta SET seq=? WHERE id=1', cursor.seq);
    pruneRetainedEvents();
    return { status: 'updated', policy: controlPolicy(), event };
}
function controlOperationFromRow(row) {
    if (!row) return null;
    return { id: row.id, conversationId: row.conversation_id, actorId: row.actor_id, type: row.type,
        status: row.status, controlVersion: row.control_version,
        uncertainMessageIds: JSON.parse(row.uncertain_message_ids), createdAt: row.created_at,
        completedAt: row.completed_at };
}
function controlOperation(operationId) {
    assertValid('Id', operationId);
    return controlOperationFromRow(one('SELECT * FROM control_operations WHERE id=?', operationId));
}
function pendingControlOperations() {
    return all("SELECT * FROM control_operations WHERE status='taking_control' ORDER BY created_at,id")
        .map(controlOperationFromRow);
}
function appendOperationEvent(operation, aggregateVersion, now) {
    const cursor = snapshot();
    cursor.seq = String(BigInt(cursor.seq) + 1n);
    const event = assertValid('Event', { schemaVersion: 1, cursor, type: 'operation.updated', occurredAt: now,
        data: { conversationId: operation.conversationId, operationId: operation.id, aggregateVersion } });
    run('INSERT INTO events(seq,conversation_id,message_id,created_at,actor_id,payload) VALUES(?,?,NULL,?,?,?)',
        cursor.seq, operation.conversationId, now, operation.actorId, JSON.stringify(event));
    run('UPDATE archive_meta SET seq=? WHERE id=1', cursor.seq);
    return event;
}
function beginControlTakeover(input) {
    assertValid('Id', input?.conversationId); assertValid('Id', input?.actorId); assertValid('Version', input?.expectedVersion);
    if (typeof input?.idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey)) fail('INVALID_IDEMPOTENCY_KEY');
    if (typeof input?.overrideOwner !== 'boolean') fail('INVALID_OVERRIDE_OWNER');
    const fingerprint = createHash('sha256').update(JSON.stringify({ actorId: input.actorId,
        conversationId: input.conversationId, expectedVersion: input.expectedVersion,
        overrideOwner: input.overrideOwner })).digest('hex');
    const prior = one('SELECT * FROM control_operations WHERE idempotency_key=?', input.idempotencyKey);
    if (prior) {
        if (prior.request_fingerprint !== fingerprint) fail('IDEMPOTENCY_KEY_REUSED');
        return { status: 'existing', operation: controlOperationFromRow(prior), control: controlState(input.conversationId) };
    }
    const current = controlState(input.conversationId);
    if (!current) return { status: 'missing' };
    if (input.expectedVersion !== current.controlVersion) return { status: 'conflict', control: current };
    if (current.ownerId && current.ownerId !== input.actorId && !input.overrideOwner) return { status: 'owner_conflict', control: current };
    const now = new Date().toISOString();
    const opId = randomUUID();
    const result = writeControlState({ conversationId: input.conversationId, actorId: input.actorId,
        expectedVersion: input.expectedVersion, state: { ...current, automationMode: 'human', ownerId: input.actorId,
            status: 'taking_control', takenAt: current.takenAt || now, handoffReason: 'operator' } });
    if (result.status === 'human_send_in_flight') return { status: 'send_in_flight', control: current };
    if (result.status !== 'updated') return result;
    run(`INSERT INTO control_operations(id,conversation_id,actor_id,type,status,control_version,uncertain_message_ids,
        idempotency_key,request_fingerprint,created_at,completed_at) VALUES(?,?,?,'takeover','taking_control',?,'[]',?,?,?,NULL)`,
        opId, input.conversationId, input.actorId, result.control.controlVersion, input.idempotencyKey, fingerprint, now);
    const operation = controlOperation(opId);
    const operationEvent = appendOperationEvent(operation, String(BigInt(one('SELECT aggregate_version FROM conversations WHERE id=?', input.conversationId).aggregate_version)), now);
    return { status: 'started', operation, control: result.control, events: [result.event, operationEvent] };
}
function completeControlTakeover(input) {
    assertValid('Id', input?.operationId);
    const ids = input.uncertainMessageIds ?? [];
    if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))) fail('INVALID_OPERATION_MESSAGES');
    const row = one('SELECT * FROM control_operations WHERE id=?', input.operationId);
    if (!row) return { status: 'missing' };
    const before = controlOperationFromRow(row);
    if (before.status === 'completed') return { status: 'unchanged', operation: before, control: controlState(row.conversation_id) };
    const control = controlState(row.conversation_id);
    if (!control || control.status !== 'taking_control' || control.controlVersion !== row.control_version) fail('CONTROL_OPERATION_CONFLICT');
    const changed = writeControlState({ conversationId: row.conversation_id, actorId: row.actor_id,
        expectedVersion: control.controlVersion, state: { ...control, status: 'confirmed' } });
    if (changed.status !== 'updated') fail('CONTROL_OPERATION_CONFLICT');
    const now = new Date().toISOString();
    const inFlightOutbounds = all("SELECT id FROM outbound_intents WHERE conversation_id=? AND state IN ('sending','delivery_unknown')",
        row.conversation_id).map(item => item.id);
    run("UPDATE control_operations SET status='completed',control_version=?,uncertain_message_ids=?,completed_at=? WHERE id=? AND status='taking_control'",
        changed.control.controlVersion, JSON.stringify([...new Set([...ids, ...inFlightOutbounds])]), now, row.id);
    const operation = controlOperation(row.id);
    const operationEvent = appendOperationEvent(operation,
        String(BigInt(one('SELECT aggregate_version FROM conversations WHERE id=?', row.conversation_id).aggregate_version)), now);
    return { status: 'completed', operation, control: changed.control, events: [changed.event, operationEvent] };
}
function controlTargets(input) {
    if (!input || !['whatsapp','telegram'].includes(input.channel) || !Array.isArray(input.candidates)
        || !input.candidates.length || input.candidates.length > 512) fail('INVALID_CONTROL_TARGET');
    if (input.accountId !== undefined && input.accountId !== null) assertValid('Id', input.accountId);
    const ids = new Set();
    for (const candidate of input.candidates) {
        assertValid('IdentityKey', candidate);
        if (candidate.channel !== input.channel || (input.accountId && candidate.accountId !== input.accountId)) fail('INVALID_CONTROL_TARGET');
        const row = lookup(candidate);
        if (row) ids.add(row.conversation_id);
    }
    return [...ids].sort().map(conversationId => {
        const row = one('SELECT c.id AS conversation_id,c.account_id,a.channel,c.* FROM conversations c JOIN accounts a ON a.id=c.account_id WHERE c.id=?', conversationId);
        const identities = all('SELECT kind,exact_value FROM identities WHERE conversation_id=? ORDER BY kind,exact_value', conversationId)
            .map(identity => ({ kind: identity.kind, exactValue: identity.exact_value }));
        return { conversationId, accountId: row.account_id, channel: row.channel, identities, control: controlStateFromRow(row) };
    });
}
function controlByIdentity(identity) {
    assertValid('IdentityKey', identity);
    const found = lookup(identity);
    if (!found) return null;
    const row = one('SELECT c.id AS conversation_id,c.account_id,a.channel,c.* FROM conversations c JOIN accounts a ON a.id=c.account_id WHERE c.id=?', found.conversation_id);
    return { conversationId: found.conversation_id, accountId: row.account_id, channel: row.channel,
        control: controlStateFromRow(row) };
}
function controlAuthority() {
    const row = one('SELECT mode,migration_id,service_ready,changed_at FROM control_authority WHERE id=1');
    return { mode: row.mode, migrationId: row.migration_id, serviceReady: row.service_ready === 1, changedAt: row.changed_at };
}
function importReportSummary(report) {
    const { entries, ...summary } = report;
    return { ...summary, entryCount: Array.isArray(entries) ? entries.length : 0 };
}
function controlImportEntries(input) {
    if (typeof input?.runId !== 'string' || !/^[0-9a-f]{64}$/.test(input.runId)) fail('INVALID_IMPORT_RUN_ID');
    const after = input.afterSourceKey ?? '';
    if (typeof after !== 'string') fail('INVALID_IMPORT_CURSOR');
    const limit = input.limit ?? 250;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail('INVALID_LIMIT');
    const rows = all('SELECT source_key,entry_json FROM control_import_entries WHERE run_id=? AND source_key>? ORDER BY source_key LIMIT ?',
        input.runId, after, limit);
    return rows.map(row => JSON.parse(row.entry_json));
}
function controlImportStatus(migrationId) {
    if (migrationId !== undefined && (typeof migrationId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(migrationId))) fail('INVALID_MIGRATION_ID');
    const migration = migrationId
        ? one('SELECT * FROM control_import_migrations WHERE migration_id=?', migrationId)
        : one('SELECT * FROM control_import_migrations ORDER BY updated_at DESC,migration_id LIMIT 1');
    if (!migration) return null;
    const run = migration.latest_run_id ? one('SELECT * FROM control_import_runs WHERE id=?', migration.latest_run_id) : null;
    return { migrationId: migration.migration_id, status: migration.status, baseEpoch: migration.base_epoch,
        baseSeq: migration.base_seq, latestRunId: migration.latest_run_id,
        run: run ? { id: run.id, reportSha256: run.report_sha256, archiveEpoch: run.archive_epoch,
            archiveSeq: run.archive_seq, status: run.status, report: importReportSummary(JSON.parse(run.report_json)) } : null,
        startedAt: migration.started_at, updatedAt: migration.updated_at, cutoverAt: migration.cutover_at };
}
function importReportDigest(report) {
    const stableReport = { ...report };
    delete stableReport.generatedAt;
    return createHash('sha256').update(stableImport(stableReport)).digest('hex');
}
function stableImport(value) {
    if (Array.isArray(value)) return '[' + value.map(stableImport).join(',') + ']';
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableImport(value[key])).join(',') + '}';
}
function reportCounts(report) {
    report.counts.imported = report.entries.filter(entry => entry.disposition === 'imported').length;
    report.counts.quarantined = report.entries.filter(entry => entry.disposition === 'quarantined').length;
    report.counts.excluded = report.entries.filter(entry => entry.disposition === 'excluded').length;
    report.counts.requiresReview = report.entries.filter(entry => entry.control?.requiresReview).length;
    report.counts.sourceRecords = report.counts.imported + report.counts.quarantined + report.counts.excluded;
}
function addImportBlocker(report, code, count = 1) {
    const existing = report.blockers.find(blocker => blocker.code === code);
    if (existing) existing.count = (existing.count || 0) + count;
    else report.blockers.push({ code, count });
}
function preservedAmbiguousQuarantines(report) {
    const quarantined = report.entries.filter(entry => entry.disposition === 'quarantined');
    if (!quarantined.length) return true;
    const decision = report.quarantineDecision;
    return decision?.decision === 'keep_blocked' && decision.applied === true
        && decision.globalMode === 'ignored_all' && report.globalPolicy?.globalMode === 'ignored_all'
        && decision.quarantinedCount === quarantined.length
        && quarantined.every(entry => entry.reason === 'identity_ambiguous'
            && Array.isArray(entry.candidateTargetIds) && entry.candidateTargetIds.length > 0);
}
function normalizeDeltaReport(report, previousReport, decisions = {}) {
    const next = JSON.parse(JSON.stringify(report));
    if (!previousReport || !Array.isArray(previousReport.entries)) return next;
    const current = new Map(next.entries.map(entry => [entry.sourceKey, entry]));
    const priorContacts = previousReport.entries.filter(entry => entry.source === 'contact'
        && (entry.disposition === 'imported' || ['source_record_removed','source_record_removed_accepted','identity_target_changed'].includes(entry.reason)));
    let removed = 0;
    let acceptedRemovals = 0;
    let acceptedIdentityChanges = 0;
    for (const previous of priorContacts) {
        const currentEntry = current.get(previous.sourceKey);
        const previousTarget = previous.reviewTargetId || previous.targetId;
        const excludedPreviouslyMapped = previousTarget && currentEntry?.disposition === 'excluded'
            && currentEntry.reason === 'no_conversation_target';
        const targetChanged = currentEntry?.disposition === 'imported' && previousTarget
            && previousTarget !== currentEntry.targetId;
        if (excludedPreviouslyMapped) {
            currentEntry.disposition = 'quarantined';
            currentEntry.reason = 'identity_target_missing';
            currentEntry.reviewTargetId = previousTarget;
            delete currentEntry.decision;
            addImportBlocker(next, 'identity_target_missing');
        } else if (targetChanged && !decisions.acceptIdentityChanges) {
            currentEntry.disposition = 'quarantined';
            currentEntry.reason = 'identity_target_changed';
            currentEntry.reviewTargetId = previousTarget;
            delete currentEntry.control;
            addImportBlocker(next, 'identity_target_changed');
        } else if (targetChanged && decisions.acceptIdentityChanges) {
            acceptedIdentityChanges += 1;
        } else if (currentEntry?.disposition === 'imported' && previous.reason === 'identity_target_changed'
            && !decisions.acceptIdentityChanges) {
            currentEntry.disposition = 'quarantined';
            currentEntry.reason = 'identity_target_changed';
            currentEntry.reviewTargetId = previousTarget;
            delete currentEntry.control;
            addImportBlocker(next, 'identity_target_changed');
        } else if (!currentEntry && previous.reason === 'source_record_removed_accepted') {
            next.entries.push(previous);
            removed += 1;
            acceptedRemovals += 1;
        } else if (!currentEntry) {
            const accepted = decisions.acceptSourceRemovals === true;
            next.entries.push({ sourceKey: previous.sourceKey, source: 'contact', sourceChecksum: previous.sourceChecksum,
                disposition: accepted ? 'excluded' : 'quarantined',
                reason: accepted ? 'source_record_removed_accepted' : 'source_record_removed',
                ...(previous.targetId ? { targetId: previous.targetId } : {}) });
            removed += 1;
            if (accepted) acceptedRemovals += 1;
        }
    }
    if (removed) {
        next.delta = { ...(next.delta || {}), removedRecords: removed };
        if (acceptedRemovals) next.delta.acceptedSourceRemovals = acceptedRemovals;
        if (removed > acceptedRemovals) addImportBlocker(next, 'source_record_removed', removed - acceptedRemovals);
    }
    if (acceptedIdentityChanges) next.delta = { ...(next.delta || {}), acceptedIdentityChanges };
    next.blockers = next.blockers.filter(blocker => blocker.code !== 'source_records_quarantined' && blocker.code !== 'records_require_review');
    reportCounts(next);
    const keepAmbiguousBlocked = decisions.preserveAmbiguousQuarantine === true
        && next.quarantineDecision?.applied === true && preservedAmbiguousQuarantines(next);
    if (next.counts.quarantined && !keepAmbiguousBlocked) addImportBlocker(next, 'source_records_quarantined', next.counts.quarantined);
    if (next.counts.requiresReview) addImportBlocker(next, 'records_require_review', next.counts.requiresReview);
    if (next.exclusions?.noConversationTarget) {
        const candidates = next.entries.filter(entry => entry.reason === 'no_conversation_target'
            || entry.reason === 'identity_target_missing');
        const excluded = candidates.filter(entry => entry.reason === 'no_conversation_target'
            && entry.disposition === 'excluded').length;
        next.exclusions.noConversationTarget.candidateCount = candidates.length;
        next.exclusions.noConversationTarget.excludedCount = excluded;
        next.exclusions.noConversationTarget.blockedCount = candidates.length - excluded;
    }
    next.entries.sort((a, b) => a.sourceKey.localeCompare(b.sourceKey));
    if (next.quarantineDecision) next.quarantineDecision.applied = keepAmbiguousBlocked;
    next.status = next.blockers.length ? 'review_required' : keepAmbiguousBlocked ? 'ready_with_quarantines' : 'ready';
    next.cutoverAllowed = next.blockers.length === 0 && (!next.counts.quarantined || keepAmbiguousBlocked);
    return next;
}
function beginControlImport(input) {
    if (typeof input?.migrationId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.migrationId)) fail('INVALID_MIGRATION_ID');
    const report = input.report;
    if (!report || report.schemaVersion !== 1 || report.dryRun !== true || !Array.isArray(report.entries)
        || !Array.isArray(report.blockers) || typeof report.cutoverAllowed !== 'boolean') fail('INVALID_IMPORT_REPORT');
    if (![6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17].includes(report.sourceManifest?.archive?.schemaVersion) || typeof report.sourceManifest.archive.dataEpoch !== 'string'
        || !/^(0|[1-9][0-9]*)$/.test(report.sourceManifest.archive.seq || '')) fail('INVALID_IMPORT_SNAPSHOT');
    const currentSnapshot = snapshot();
    if (report.sourceManifest.archive.dataEpoch !== currentSnapshot.dataEpoch || report.sourceManifest.archive.seq !== currentSnapshot.seq) {
        fail('ARCHIVE_SNAPSHOT_CHANGED');
    }
    const authority = one('SELECT mode FROM control_authority WHERE id=1');
    if (authority.mode !== 'legacy') fail('CONTROL_AUTHORITY_ALREADY_SWITCHED');
    const digest = importReportDigest(report);
    const runId = createHash('sha256').update(`${input.migrationId}:${digest}`).digest('hex');
    const existingRun = one('SELECT id,report_sha256,report_json,status FROM control_import_runs WHERE id=?', runId);
    if (existingRun) {
        if (existingRun.report_sha256 !== digest) fail('IMPORT_RUN_CONFLICT');
        return { migrationId: input.migrationId, runId, status: existingRun.status,
            report: importReportSummary(JSON.parse(existingRun.report_json)), resumed: true };
    }
    const previousMigration = one('SELECT * FROM control_import_migrations WHERE migration_id=?', input.migrationId);
    if (previousMigration && ['cutover','cutover_applying','rolling_back','rolled_back'].includes(previousMigration.status)) {
        fail('IMPORT_MIGRATION_CLOSED');
    }
    let preparedReport = JSON.parse(JSON.stringify(report));
    if (previousMigration?.latest_run_id) {
        const previousRun = one('SELECT report_json FROM control_import_runs WHERE id=?', previousMigration.latest_run_id);
        if (previousRun) preparedReport = normalizeDeltaReport(preparedReport, JSON.parse(previousRun.report_json), input.decisions || {});
    }
    const preparedDigest = importReportDigest(preparedReport);
    const preparedRunId = createHash('sha256').update(`${input.migrationId}:${preparedDigest}`).digest('hex');
    const resumedRun = one('SELECT report_sha256,report_json,status FROM control_import_runs WHERE id=?', preparedRunId);
    if (resumedRun) {
        if (resumedRun.report_sha256 !== preparedDigest) fail('IMPORT_RUN_CONFLICT');
        return { migrationId: input.migrationId, runId: preparedRunId, status: resumedRun.status,
            report: importReportSummary(JSON.parse(resumedRun.report_json)), resumed: true };
    }
    const now = new Date().toISOString();
    if (!previousMigration) {
        run(`INSERT INTO control_import_migrations(migration_id,status,base_epoch,base_seq,latest_run_id,started_at,updated_at,cutover_at)
            VALUES(?,?,?,?,?,?,?,NULL)`, input.migrationId, 'staging', currentSnapshot.dataEpoch, currentSnapshot.seq,
        preparedRunId, now, now);
    } else {
        run("UPDATE control_import_migrations SET status='staging',latest_run_id=?,updated_at=? WHERE migration_id=?",
            preparedRunId, now, input.migrationId);
    }
    run(`INSERT INTO control_import_runs(id,migration_id,report_sha256,report_json,archive_epoch,archive_seq,status,created_at,verified_at)
        VALUES(?,?,?,?,?,?,'staging',?,NULL)`, preparedRunId, input.migrationId, preparedDigest,
    JSON.stringify(preparedReport), currentSnapshot.dataEpoch, currentSnapshot.seq, now);
    return { migrationId: input.migrationId, runId: preparedRunId, status: 'staging',
        report: importReportSummary(preparedReport), resumed: false };
}
function stageControlImportBatch(input) {
    if (typeof input?.runId !== 'string' || !/^[0-9a-f]{64}$/.test(input.runId)
        || !Number.isInteger(input.offset) || input.offset < 0) fail('INVALID_IMPORT_BATCH');
    const runRow = one('SELECT status,report_json FROM control_import_runs WHERE id=?', input.runId);
    if (!runRow) fail('IMPORT_RUN_MISSING');
    if (runRow.status !== 'staging') fail('IMPORT_RUN_NOT_STAGING');
    const reportEntries = JSON.parse(runRow.report_json).entries;
    const limit = input.limit ?? 250;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail('INVALID_LIMIT');
    const entries = reportEntries.slice(input.offset, input.offset + limit);
    for (const entry of entries) {
        if (typeof entry?.sourceKey !== 'string' || !/^(contact|settings):[0-9a-f]{64}$/.test(entry.sourceKey)
            || !['imported','quarantined','excluded'].includes(entry.disposition)) fail('INVALID_IMPORT_ENTRY');
        const status = entry.disposition === 'imported' ? 'pending' : entry.disposition;
        const value = JSON.stringify(entry);
        const existing = one('SELECT entry_json FROM control_import_entries WHERE run_id=? AND source_key=?', input.runId, entry.sourceKey);
        if (existing) {
            if (existing.entry_json !== value) fail('IMPORT_ENTRY_CONFLICT');
            continue;
        }
        run('INSERT INTO control_import_entries(run_id,source_key,disposition,status,entry_json) VALUES(?,?,?,?,?)',
            input.runId, entry.sourceKey, entry.disposition, status, value);
    }
    return { staged: one('SELECT COUNT(*) AS n FROM control_import_entries WHERE run_id=?', input.runId).n,
        batchCount: entries.length };
}
function verifyControlImport(input) {
    const runRow = one('SELECT * FROM control_import_runs WHERE id=?', input?.runId);
    if (!runRow) fail('IMPORT_RUN_MISSING');
    if (['verified','blocked','cutover'].includes(runRow.status)) return { status: runRow.status,
        report: importReportSummary(JSON.parse(runRow.report_json)) };
    if (runRow.status !== 'staging') fail('IMPORT_RUN_NOT_STAGING');
    const report = JSON.parse(runRow.report_json);
    const staged = one('SELECT COUNT(*) AS n FROM control_import_entries WHERE run_id=?', input.runId).n;
    if (staged !== report.entries.length) fail('IMPORT_STAGE_INCOMPLETE');
    const invalid = one("SELECT COUNT(*) AS n FROM control_import_entries WHERE run_id=? AND ((disposition='imported' AND status!='pending') OR (disposition='quarantined' AND status!='quarantined') OR (disposition='excluded' AND status!='excluded'))", input.runId).n;
    if (invalid) fail('IMPORT_STAGE_INCONSISTENT');
    const noCutover = report.cutoverAllowed !== true || report.blockers.length > 0 || !preservedAmbiguousQuarantines(report);
    const status = noCutover ? 'blocked' : 'verified';
    const now = new Date().toISOString();
    run('UPDATE control_import_runs SET status=?,verified_at=? WHERE id=?', status, now, input.runId);
    run('UPDATE control_import_migrations SET status=?,updated_at=? WHERE migration_id=?', status, now, runRow.migration_id);
    return { status, report: importReportSummary(report) };
}
function migrationRow(migrationId) {
    if (typeof migrationId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(migrationId)) fail('INVALID_MIGRATION_ID');
    const row = one('SELECT * FROM control_import_migrations WHERE migration_id=?', migrationId);
    if (!row) fail('IMPORT_MIGRATION_MISSING');
    return row;
}
function latestImportRun(migration) {
    if (!migration.latest_run_id) fail('IMPORT_RUN_MISSING');
    const row = one('SELECT * FROM control_import_runs WHERE id=? AND migration_id=?', migration.latest_run_id, migration.migration_id);
    if (!row) fail('IMPORT_RUN_MISSING');
    return row;
}
function setControlServiceReady(input) {
    if (typeof input?.ready !== 'boolean') fail('INVALID_SERVICE_READINESS');
    const status = one("SELECT status FROM control_import_migrations WHERE status IN ('cutover_applying','rolling_back') LIMIT 1");
    if (status) fail('CONTROL_CUTOVER_RECOVERY_REQUIRED');
    run('UPDATE control_authority SET service_ready=?,changed_at=? WHERE id=1', input.ready ? 1 : 0, new Date().toISOString());
    return controlAuthority();
}
function startControlCutover(input) {
    const migration = migrationRow(input?.migrationId);
    const authority = one('SELECT mode,service_ready FROM control_authority WHERE id=1');
    if (authority.mode !== 'legacy') fail('CONTROL_AUTHORITY_ALREADY_SWITCHED');
    if (authority.service_ready !== 1) fail('CONTROL_SERVICE_NOT_READY');
    if (migration.status === 'cutover_applying') return { status: migration.status, runId: migration.latest_run_id };
    if (migration.status !== 'verified') fail('IMPORT_NOT_VERIFIED');
    const runRow = latestImportRun(migration);
    const report = JSON.parse(runRow.report_json);
    if (runRow.status !== 'verified' || report.cutoverAllowed !== true || report.blockers.length) fail('IMPORT_CUTOVER_BLOCKED');
    const now = new Date().toISOString();
    run("UPDATE control_import_migrations SET status='cutover_applying',updated_at=? WHERE migration_id=?", now, migration.migration_id);
    run("UPDATE control_import_runs SET status='cutover_applying' WHERE id=?", runRow.id);
    return { status: 'cutover_applying', runId: runRow.id };
}
function rowControlProjection(row) {
    return { accessPolicy: row.access_policy, automationMode: row.automation_mode,
        lifecycle: row.lifecycle, ownerId: row.owner_id, status: row.control_status,
        takenAt: row.taken_at, handoffReason: row.handoff_reason,
        controlVersion: row.control_version, contextVersion: row.context_version,
        profileKey: row.profile_key, requiresReview: row.requires_review === 1,
        reviewReasons: row.control_review_reason ? row.control_review_reason.split(',') : [] };
}
function importControlProjection(entry) {
    const control = entry.control;
    if (!control || typeof control !== 'object') fail('INVALID_IMPORT_CONTROL');
    const state = { accessPolicy: control.accessPolicy, automationMode: control.automationMode,
        lifecycle: control.lifecycle, ownerId: control.ownerId, controlVersion: '1', contextVersion: '1',
        status: 'confirmed', takenAt: control.takenAt, handoffReason: control.handoffReason,
        profileKey: control.profileKey, requiresReview: control.requiresReview, reviewReasons: control.reviewReasons };
    assertValid('ConversationControl', state);
    if (typeof control.requiresReview !== 'boolean' || !Array.isArray(control.reviewReasons)
        || control.reviewReasons.some(reason => !['invalid_legacy_state','invalid_profile_key','profile_inventory_unavailable','profile_missing'].includes(reason))) {
        fail('INVALID_IMPORT_REVIEW_STATE');
    }
    if (control.profileKey !== null && (typeof control.profileKey !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(control.profileKey))) {
        fail('INVALID_IMPORT_PROFILE');
    }
    return { ...state, profileKey: control.profileKey,
        requiresReview: control.requiresReview, reviewReasons: [...new Set(control.reviewReasons)].sort() };
}
function projectionEquals(left, right) {
    return stable(left) === stable(right);
}
function controlProjectionEquals(left, right) {
    const leftValues = { ...left }, rightValues = { ...right };
    delete leftValues.controlVersion; delete leftValues.contextVersion;
    delete rightValues.controlVersion; delete rightValues.contextVersion;
    return projectionEquals(leftValues, rightValues);
}
function controlSnapshot(row) {
    return { state: rowControlProjection(row), aggregateVersion: row.aggregate_version };
}
function setPolicyFromImport(entry, migrationId) {
    const row = one('SELECT * FROM control_policy WHERE id=1');
    const before = { globalMode: row.global_mode, globalProfileKey: row.global_profile_key,
        policyVersion: row.policy_version, requiresReview: row.requires_review === 1, reviewReason: row.review_reason };
    run(`INSERT OR IGNORE INTO control_policy_snapshots(migration_id,before_state,applied_state,applied)
        VALUES(?,?,?,0)`, migrationId, JSON.stringify(before), JSON.stringify(before));
    let globalMode = row.global_mode;
    let globalProfileKey = row.global_profile_key;
    if (entry.field === 'globalMode') {
        if (!['allowed_all','ignored_all'].includes(entry.plannedValue)) fail('INVALID_IMPORT_GLOBAL_MODE');
        globalMode = entry.plannedValue;
    } else if (entry.field === 'currentProfile') {
        if (typeof entry.plannedProfile !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(entry.plannedProfile)) fail('INVALID_IMPORT_GLOBAL_PROFILE');
        globalProfileKey = entry.plannedProfile;
    } else fail('INVALID_IMPORT_SETTINGS_FIELD');
    const changed = globalMode !== row.global_mode || globalProfileKey !== row.global_profile_key || row.requires_review !== 0 || row.review_reason !== null;
    const policyVersion = changed ? String(BigInt(row.policy_version) + 1n) : row.policy_version;
    run('UPDATE control_policy SET global_mode=?,global_profile_key=?,policy_version=?,requires_review=0,review_reason=NULL WHERE id=1',
        globalMode, globalProfileKey, policyVersion);
    const appliedState = { globalMode, globalProfileKey, policyVersion, requiresReview: false, reviewReason: null };
    run('UPDATE control_policy_snapshots SET applied_state=?,applied=1 WHERE migration_id=?', JSON.stringify(appliedState), migrationId);
    return changed;
}
function applyControlImportEntry(migrationId, entry) {
    if (entry.source === 'settings' || entry.source === 'settings_default') {
        setPolicyFromImport(entry, migrationId);
        return null;
    }
    if (entry.source !== 'contact' || typeof entry.targetId !== 'string') fail('INVALID_IMPORT_TARGET');
    const row = one('SELECT * FROM conversations WHERE id=?', entry.targetId);
    if (!row) fail('IMPORT_TARGET_MISSING');
    const currentState = rowControlProjection(row);
    const desired = importControlProjection(entry);
    const desiredState = { ...desired, controlVersion: currentState.controlVersion, contextVersion: currentState.contextVersion };
    const desiredWithoutVersions = { ...desiredState };
    const currentWithoutVersions = { ...currentState };
    delete desiredWithoutVersions.controlVersion; delete currentWithoutVersions.controlVersion;
    delete desiredWithoutVersions.contextVersion; delete currentWithoutVersions.contextVersion;
    const changed = !projectionEquals(currentWithoutVersions, desiredWithoutVersions);
    run(`INSERT OR IGNORE INTO control_import_snapshots(migration_id,conversation_id,before_state,applied_state,applied)
        VALUES(?,?,?,?,0)`, migrationId, entry.targetId, JSON.stringify(controlSnapshot(row)), JSON.stringify(controlSnapshot(row)));
    const saved = one('SELECT before_state,applied_state FROM control_import_snapshots WHERE migration_id=? AND conversation_id=?', migrationId, entry.targetId);
    if (!projectionEquals(JSON.parse(saved.applied_state), controlSnapshot(row))) fail('IMPORT_APPLY_CONFLICT');
    if (!changed) {
        run('UPDATE control_import_snapshots SET applied=1 WHERE migration_id=? AND conversation_id=?', migrationId, entry.targetId);
        return null;
    }
    const controlVersion = String(BigInt(currentState.controlVersion) + 1n);
    const profileChanged = currentState.profileKey !== desired.profileKey;
    const contextVersion = profileChanged ? String(BigInt(currentState.contextVersion) + 1n) : currentState.contextVersion;
    const aggregateVersion = String(BigInt(row.aggregate_version) + 1n);
    const reviewReason = desired.reviewReasons.length ? desired.reviewReasons.join(',') : null;
    run(`UPDATE conversations SET access_policy=?,automation_mode=?,lifecycle=?,owner_id=?,control_version=?,context_version=?,
        control_status=?,taken_at=?,handoff_reason=?,profile_key=?,requires_review=?,control_review_reason=?,aggregate_version=? WHERE id=?`,
    desired.accessPolicy, desired.automationMode, desired.lifecycle, desired.ownerId, controlVersion, contextVersion,
    desired.status, desired.takenAt, desired.handoffReason, desired.profileKey, desired.requiresReview ? 1 : 0,
    reviewReason, aggregateVersion, entry.targetId);
    const cursor = snapshot();
    cursor.seq = String(BigInt(cursor.seq) + 1n);
    const now = new Date().toISOString();
    const event = assertValid('Event', { schemaVersion: 1, cursor, type: 'control.changed', occurredAt: now,
        data: { conversationId: entry.targetId, aggregateVersion, controlVersion } });
    run('INSERT INTO events(seq,conversation_id,message_id,created_at,actor_id,payload) VALUES(?,?,?,?,NULL,?)',
        cursor.seq, entry.targetId, null, now, JSON.stringify(event));
    run('UPDATE archive_meta SET seq=? WHERE id=1', cursor.seq);
    run('UPDATE control_import_snapshots SET applied_state=?,applied=1 WHERE migration_id=? AND conversation_id=?',
        JSON.stringify({ state: rowControlProjection(one('SELECT * FROM conversations WHERE id=?', entry.targetId)), aggregateVersion }),
        migrationId, entry.targetId);
    return event;
}
function applyControlCutoverBatch(input) {
    const migration = migrationRow(input?.migrationId);
    if (migration.status !== 'cutover_applying') fail('CONTROL_CUTOVER_NOT_STARTED');
    const authority = one('SELECT mode,service_ready FROM control_authority WHERE id=1');
    if (authority.mode !== 'legacy' || authority.service_ready !== 1) fail('CONTROL_SERVICE_NOT_READY');
    const limit = input.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail('INVALID_LIMIT');
    const runRow = latestImportRun(migration);
    const rows = all("SELECT source_key,entry_json FROM control_import_entries WHERE run_id=? AND disposition='imported' AND status='pending' ORDER BY source_key LIMIT ?", runRow.id, limit);
    const events = [];
    for (const row of rows) {
        const entry = JSON.parse(row.entry_json);
        const event = applyControlImportEntry(migration.migration_id, entry);
        if (event) events.push(event);
        run("UPDATE control_import_entries SET status='applied' WHERE run_id=? AND source_key=?", runRow.id, row.source_key);
    }
    if (events.length) pruneRetainedEvents();
    const remaining = one("SELECT COUNT(*) AS n FROM control_import_entries WHERE run_id=? AND disposition='imported' AND status='pending'", runRow.id).n;
    return { status: 'cutover_applying', applied: rows.length, remaining, events };
}
function verifyAppliedImport(migration, runRow) {
    const report = JSON.parse(runRow.report_json);
    if (report.cutoverAllowed !== true || report.blockers.length || !preservedAmbiguousQuarantines(report)) fail('IMPORT_CUTOVER_BLOCKED');
    const pending = one("SELECT COUNT(*) AS n FROM control_import_entries WHERE run_id=? AND disposition='imported' AND status!='applied'", runRow.id).n;
    if (pending) fail('IMPORT_APPLY_INCOMPLETE');
    const entries = all("SELECT entry_json FROM control_import_entries WHERE run_id=? AND disposition='imported' ORDER BY source_key", runRow.id)
        .map(row => JSON.parse(row.entry_json));
    const expectedByTarget = new Map();
    for (const entry of entries) if (entry.source === 'contact') {
        const desired = importControlProjection(entry);
        const previous = expectedByTarget.get(entry.targetId);
        if (previous && !projectionEquals(previous, desired)) fail('IMPORT_TARGET_CONFLICT');
        expectedByTarget.set(entry.targetId, desired);
    }
    for (const [conversationId, desired] of expectedByTarget) {
        const row = one('SELECT * FROM conversations WHERE id=?', conversationId);
        if (!row || !controlProjectionEquals(rowControlProjection(row), desired)) fail('IMPORT_VERIFY_CONTROL_MISMATCH');
    }
    const policy = one('SELECT global_mode,global_profile_key,requires_review FROM control_policy WHERE id=1');
    if (policy.global_mode !== report.globalPolicy.globalMode || policy.global_profile_key !== report.globalPolicy.globalProfile
        || policy.requires_review !== 0) fail('IMPORT_VERIFY_POLICY_MISMATCH');
    if (one('PRAGMA integrity_check').integrity_check !== 'ok' || all('PRAGMA foreign_key_check').length) fail('ARCHIVE_CORRUPT');
    return report;
}
function finishControlCutover(input) {
    const migration = migrationRow(input?.migrationId);
    if (migration.status !== 'cutover_applying') fail('CONTROL_CUTOVER_NOT_STARTED');
    const authority = one('SELECT mode,service_ready FROM control_authority WHERE id=1');
    if (authority.mode !== 'legacy' || authority.service_ready !== 1) fail('CONTROL_SERVICE_NOT_READY');
    const runRow = latestImportRun(migration);
    verifyAppliedImport(migration, runRow);
    const now = new Date().toISOString();
    run("UPDATE control_authority SET mode='sqlite',migration_id=?,changed_at=? WHERE id=1", migration.migration_id, now);
    run("UPDATE control_import_runs SET status='cutover' WHERE id=?", runRow.id);
    run("UPDATE control_import_migrations SET status='cutover',cutover_at=?,updated_at=? WHERE migration_id=?", now, now, migration.migration_id);
    return { status: 'cutover', authority: controlAuthority(), snapshot: snapshot() };
}
function rollbackControlCutoverBatch(input) {
    const migration = migrationRow(input?.migrationId);
    if (!['cutover_applying','rolling_back','verified','blocked','staging'].includes(migration.status)) fail('IMPORT_ROLLBACK_UNAVAILABLE');
    if (one('SELECT mode FROM control_authority WHERE id=1').mode !== 'legacy') fail('CONTROL_AUTHORITY_ALREADY_SWITCHED');
    if (migration.status !== 'rolling_back') {
        run("UPDATE control_import_migrations SET status='rolling_back',updated_at=? WHERE migration_id=?", new Date().toISOString(), migration.migration_id);
        const runRow = latestImportRun(migration);
        run("UPDATE control_import_runs SET status='rolling_back' WHERE id=?", runRow.id);
    }
    const limit = input.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail('INVALID_LIMIT');
    const snapshots = all('SELECT * FROM control_import_snapshots WHERE migration_id=? AND applied=1 ORDER BY conversation_id LIMIT ?',
        migration.migration_id, limit);
    const events = [];
    for (const saved of snapshots) {
        const row = one('SELECT * FROM conversations WHERE id=?', saved.conversation_id);
        if (!row) fail('IMPORT_ROLLBACK_TARGET_MISSING');
        const appliedState = JSON.parse(saved.applied_state);
        if (!projectionEquals(controlSnapshot(row), appliedState)) fail('IMPORT_ROLLBACK_CONFLICT');
        const before = JSON.parse(saved.before_state);
        const current = rowControlProjection(row);
        const prior = before.state;
        const sameValue = controlProjectionEquals(current, prior);
        if (!sameValue) {
            const controlVersion = String(BigInt(current.controlVersion) + 1n);
            const contextVersion = current.profileKey !== prior.profileKey
                ? String(BigInt(current.contextVersion) + 1n) : current.contextVersion;
            const aggregateVersion = String(BigInt(row.aggregate_version) + 1n);
            run(`UPDATE conversations SET access_policy=?,automation_mode=?,lifecycle=?,owner_id=?,control_version=?,context_version=?,
                control_status=?,taken_at=?,handoff_reason=?,profile_key=?,requires_review=?,control_review_reason=?,aggregate_version=? WHERE id=?`,
            prior.accessPolicy, prior.automationMode, prior.lifecycle, prior.ownerId, controlVersion, contextVersion,
            prior.status, prior.takenAt, prior.handoffReason, prior.profileKey, prior.requiresReview ? 1 : 0,
            prior.reviewReasons.length ? prior.reviewReasons.join(',') : null, aggregateVersion, saved.conversation_id);
            const cursor = snapshot(); cursor.seq = String(BigInt(cursor.seq) + 1n);
            const now = new Date().toISOString();
            const event = assertValid('Event', { schemaVersion: 1, cursor, type: 'control.changed', occurredAt: now,
                data: { conversationId: saved.conversation_id, aggregateVersion, controlVersion } });
            run('INSERT INTO events(seq,conversation_id,message_id,created_at,actor_id,payload) VALUES(?,?,?,?,NULL,?)',
                cursor.seq, saved.conversation_id, null, now, JSON.stringify(event));
            run('UPDATE archive_meta SET seq=? WHERE id=1', cursor.seq);
            events.push(event);
        }
        run('UPDATE control_import_snapshots SET applied=0 WHERE migration_id=? AND conversation_id=?', migration.migration_id, saved.conversation_id);
    }
    const remainingConversations = one('SELECT COUNT(*) AS n FROM control_import_snapshots WHERE migration_id=? AND applied=1', migration.migration_id).n;
    if (remainingConversations === 0) {
        const savedPolicy = one('SELECT * FROM control_policy_snapshots WHERE migration_id=? AND applied=1', migration.migration_id);
        if (savedPolicy) {
            const current = one('SELECT * FROM control_policy WHERE id=1');
            const appliedState = JSON.parse(savedPolicy.applied_state);
            const currentState = { globalMode: current.global_mode, globalProfileKey: current.global_profile_key,
                policyVersion: current.policy_version, requiresReview: current.requires_review === 1, reviewReason: current.review_reason };
            if (!projectionEquals(currentState, appliedState)) fail('IMPORT_ROLLBACK_CONFLICT');
            const before = JSON.parse(savedPolicy.before_state);
            const policyVersion = String(BigInt(current.policy_version) + 1n);
            run('UPDATE control_policy SET global_mode=?,global_profile_key=?,policy_version=?,requires_review=?,review_reason=? WHERE id=1',
                before.globalMode, before.globalProfileKey, policyVersion, before.requiresReview ? 1 : 0, before.reviewReason);
            run('UPDATE control_policy_snapshots SET applied=0 WHERE migration_id=?', migration.migration_id);
        }
    }
    const remaining = one('SELECT COUNT(*) AS n FROM control_import_snapshots WHERE migration_id=? AND applied=1', migration.migration_id).n
        + one('SELECT COUNT(*) AS n FROM control_policy_snapshots WHERE migration_id=? AND applied=1', migration.migration_id).n;
    if (events.length) pruneRetainedEvents();
    return { status: 'rolling_back', rolledBack: snapshots.length, remaining, events };
}
function finishControlRollback(input) {
    const migration = migrationRow(input?.migrationId);
    if (migration.status !== 'rolling_back') fail('IMPORT_ROLLBACK_NOT_STARTED');
    if (one("SELECT COUNT(*) AS n FROM control_import_snapshots WHERE migration_id=? AND applied=1", migration.migration_id).n
        || one("SELECT COUNT(*) AS n FROM control_policy_snapshots WHERE migration_id=? AND applied=1", migration.migration_id).n) fail('IMPORT_ROLLBACK_INCOMPLETE');
    const runRow = latestImportRun(migration);
    const now = new Date().toISOString();
    run("UPDATE control_import_runs SET status='rolled_back' WHERE migration_id=? AND status IN ('staging','blocked','verified','cutover_applying','rolling_back')", migration.migration_id);
    run("UPDATE control_import_migrations SET status='rolled_back',updated_at=? WHERE migration_id=?", now, migration.migration_id);
    return { status: 'rolled_back', migrationId: migration.migration_id, latestRunId: runRow.id, authority: controlAuthority() };
}
function pruneRetainedEvents() {
    const cutoff = retentionCutoff(snapshot().seq);
    if (cutoff !== null) {
        run(`DELETE FROM events WHERE length(seq)<length(?) OR (length(seq)=length(?) AND seq<=?)`, cutoff, cutoff, cutoff);
    }
}
function updateTranscription(input) {
    assertValid('Id', input.messageId);
    if (!['not_requested','pending'].includes(input.expectedStatus)
        || !(input.expectedStatus === 'not_requested' ? ['pending','failed'] : ['completed','failed']).includes(input.status)
        || input.status !== 'completed' && input.transcript != null) fail('INVALID_TRANSCRIPTION');
    if (input.status === 'completed') {
        assertValid('StoredText', input.transcript);
        if (!input.transcript.trim()) fail('INVALID_TRANSCRIPTION');
    }
    const row = one('SELECT payload FROM messages WHERE id=?', input.messageId);
    if (!row) return { status: 'missing' }; // Purge never resurrects a body.
    const message = JSON.parse(row.payload);
    if (message.content.type !== 'audio') fail('INVALID_TRANSCRIPTION');
    if (message.content.transcriptionStatus !== input.expectedStatus) return { status: 'unchanged' };
    message.content = { ...message.content, transcriptionStatus: input.status, transcript: input.transcript ?? null };
    assertValid('Message', message);
    const c = one('SELECT aggregate_version FROM conversations WHERE id=?', message.conversationId);
    const aggregate = String(BigInt(c.aggregate_version) + 1n);
    run('UPDATE messages SET payload=? WHERE id=?', JSON.stringify(message), message.id);
    run('UPDATE conversations SET aggregate_version=? WHERE id=?', aggregate, message.conversationId);
    const pendingDispatch = one("SELECT status FROM legacy_dispatch WHERE message_id=? AND status='waiting'", message.id);
    if (pendingDispatch) {
        if (input.status === 'completed') {
            run("UPDATE legacy_dispatch SET status='pending' WHERE message_id=? AND status='waiting'", message.id);
        } else if (input.status === 'failed') {
            run("UPDATE legacy_dispatch SET status='skipped',payload='{}',resume_metadata=NULL WHERE message_id=? AND status='waiting'", message.id);
        }
    }
    // Fingerprint, inboundSeq, activity and capture time refer to the original.
    const event = appendMessageEvent(message, aggregate, 'message.updated', new Date().toISOString());
    pruneRetainedEvents();
    return { status: 'updated', message, event };
}
function pendingLegacyDispatches(input = {}) {
    const limit = input.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) fail('INVALID_LIMIT');
    return all(`SELECT d.message_id,d.status,d.payload,d.attempts,d.last_error,m.payload message_payload
        FROM legacy_dispatch d JOIN messages m ON m.id=d.message_id
        WHERE d.status='pending' ORDER BY d.seq LIMIT ?`, limit).map(row => {
        const message = JSON.parse(row.payload), stored = JSON.parse(row.message_payload);
        const text = message.isAudio ? stored.content.transcript || ''
            : stored.content.type === 'text' ? stored.content.text : stored.content.caption || '';
        return { messageId: row.message_id, status: row.status,
            message: { ...message, text, transcript: message.isAudio ? text : '' },
            attempts: row.attempts, lastError: row.last_error };
    });
}
function markLegacyDispatched(input) {
    assertValid('Id', input.messageId);
    const now = new Date().toISOString();
    const changed = run("UPDATE legacy_dispatch SET status='dispatched',payload='{}',dispatched_at=?,last_error=NULL WHERE message_id=? AND status='pending'", now, input.messageId).changes;
    return { status: changed ? 'dispatched' : one('SELECT status FROM legacy_dispatch WHERE message_id=?', input.messageId)?.status ?? 'missing' };
}
function retryLegacyDispatch(input) {
    assertValid('Id', input.messageId);
    const code = typeof input.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(input.code) ? input.code : 'HANDLER_FAILED';
    const changed = run("UPDATE legacy_dispatch SET attempts=attempts+1,last_error=? WHERE message_id=? AND status='pending'", code, input.messageId).changes;
    return { status: changed ? 'pending' : one('SELECT status FROM legacy_dispatch WHERE message_id=?', input.messageId)?.status ?? 'missing' };
}
function page(input) {
    assertValid('Id', input.conversationId);
    const limit = input.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('INVALID_LIMIT');
    let rows;
    if (input.before) {
        assertValid('Timestamp', input.before.occurredAt); assertValid('Id', input.before.id);
        const beforeTime = new Date(input.before.occurredAt).toISOString();
        rows = all('SELECT payload FROM messages WHERE conversation_id=? AND (occurred_at<? OR (occurred_at=? AND id<?)) ORDER BY occurred_at DESC,id DESC LIMIT ?', input.conversationId, beforeTime, beforeTime, input.before.id, limit);
    } else rows = all('SELECT payload FROM messages WHERE conversation_id=? ORDER BY occurred_at DESC,id DESC LIMIT ?', input.conversationId, limit);
    return rows.reverse().map(row => JSON.parse(row.payload));
}
function conversationPage(input = {}) {
    const limit = input.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('INVALID_LIMIT');
    if (input.before) {
        assertValid('Timestamp', input.before.lastActivityAt);
        assertValid('Id', input.before.id);
        const beforeTime = new Date(input.before.lastActivityAt).toISOString();
        return all(`SELECT * FROM conversations
            WHERE last_activity_at<? OR (last_activity_at=? AND id<?)
            ORDER BY last_activity_at DESC,id DESC LIMIT ?`, beforeTime, beforeTime, input.before.id, limit);
    }
    return all('SELECT * FROM conversations ORDER BY last_activity_at DESC,id DESC LIMIT ?', limit);
}
function countConversationsByProfile(input = {}) {
    if (typeof input.profileKey !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(input.profileKey)) fail('INVALID_PROFILE_KEY');
    const row = one('SELECT COUNT(*) AS n FROM conversations WHERE profile_key=?', input.profileKey);
    return row?.n ?? 0;
}
function conversationRows(input = {}) {
    if (input.actorId !== undefined) assertValid('Id', input.actorId);
    if (input.accountId !== undefined && input.accountId !== null) assertValid('Id', input.accountId);
    if (input.channel !== undefined && input.channel !== null && !['whatsapp', 'telegram'].includes(input.channel)) fail('INVALID_CHANNEL');
    if (input.lifecycle !== undefined && input.lifecycle !== null && !['open', 'resolved'].includes(input.lifecycle)) fail('INVALID_LIFECYCLE');
    if (input.profileKey !== undefined && input.profileKey !== null
        && (typeof input.profileKey !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(input.profileKey))) fail('INVALID_PROFILE_KEY');
    const limit = input.limit ?? 250;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail('INVALID_LIMIT');
    const params = [input.actorId ?? ''];
    let where = [];
    if (input.accountId) { where.push('c.account_id=?'); params.push(input.accountId); }
    if (input.channel) { where.push('a.channel=?'); params.push(input.channel); }
    if (input.lifecycle) { where.push('c.lifecycle=?'); params.push(input.lifecycle); }
    if (input.profileKey) { where.push('c.profile_key=?'); params.push(input.profileKey); }
    if (input.before) {
        assertValid('Id', input.before.id);
        if (input.before.lastActivityAt === null) {
            where.push('c.last_activity_at IS NULL AND c.id<?'); params.push(input.before.id);
        } else {
            assertValid('Timestamp', input.before.lastActivityAt);
            const beforeTime = new Date(input.before.lastActivityAt).toISOString();
            where.push('(c.last_activity_at<? OR (c.last_activity_at=? AND c.id<?) OR c.last_activity_at IS NULL)');
            params.push(beforeTime, beforeTime, input.before.id);
        }
    }
    params.push(limit);
    const rows = all(`SELECT c.*, a.channel,
            (SELECT json_group_array(json_object('kind',i.kind,'exactValue',i.exact_value))
                FROM identities i WHERE i.conversation_id=c.id) AS identity_keys,
            (SELECT MIN(m.ingested_at) FROM messages m WHERE m.conversation_id=c.id) AS first_ingested_at,
            (SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id AND m.inbound_seq IS NOT NULL
                AND (length(m.inbound_seq) > length(COALESCE(rc.through_inbound_seq,'0'))
                    OR (length(m.inbound_seq) = length(COALESCE(rc.through_inbound_seq,'0'))
                        AND m.inbound_seq > COALESCE(rc.through_inbound_seq,'0')))) AS unread_count
        FROM conversations c JOIN accounts a ON a.id=c.account_id
        LEFT JOIN read_cursors rc ON rc.conversation_id=c.id AND rc.actor_id=?
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY c.last_activity_at DESC,c.id DESC LIMIT ?`,
    ...params);
    return rows.map(row => ({ ...row, identity_keys: JSON.parse(row.identity_keys) }));
}
function conversationView(input) {
    assertValid('Id', input?.conversationId);
    assertValid('Id', input?.actorId);
    // The list method is cursor-ordered; details must be looked up by ID without
    // returning other conversations, so use a constrained query with the same DTO.
    const row = one(`SELECT c.*, a.channel,
            (SELECT json_group_array(json_object('kind',i.kind,'exactValue',i.exact_value))
                FROM identities i WHERE i.conversation_id=c.id) AS identity_keys,
            (SELECT MIN(m.ingested_at) FROM messages m WHERE m.conversation_id=c.id) AS first_ingested_at,
            (SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id AND m.inbound_seq IS NOT NULL AND (
                length(m.inbound_seq) > length(COALESCE(rc.through_inbound_seq,'0'))
                OR (length(m.inbound_seq) = length(COALESCE(rc.through_inbound_seq,'0'))
                    AND m.inbound_seq > COALESCE(rc.through_inbound_seq,'0')))) AS unread_count
        FROM conversations c JOIN accounts a ON a.id=c.account_id
        LEFT JOIN read_cursors rc ON rc.conversation_id=c.id AND rc.actor_id=? WHERE c.id=?`,
    input.actorId, input.conversationId);
    if (!row) return null;
    row.identity_keys = JSON.parse(row.identity_keys);
    return row;
}
function conversationAddress(input) {
    assertValid('Id', input?.conversationId);
    return one(`SELECT c.account_id AS accountId,a.channel,i.kind,i.exact_value AS exactValue
        FROM conversations c JOIN accounts a ON a.id=c.account_id
        JOIN identities i ON i.id=c.canonical_id WHERE c.id=?`, input.conversationId) || null;
}
function listAccounts() {
    return all('SELECT id,channel FROM accounts ORDER BY channel,id');
}
function summary(input) {
    assertValid('Timestamp', input?.from);
    assertValid('Timestamp', input?.to);
    const from = new Date(input.from).toISOString();
    const to = new Date(input.to).toISOString();
    const fromMs = Date.parse(from), toMs = Date.parse(to);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs
        || toMs - fromMs > 90 * 24 * 60 * 60 * 1000) fail('INVALID_SUMMARY_PERIOD');

    const channels = new Map();
    const channelRow = channel => {
        if (!channels.has(channel)) channels.set(channel, { channel, inboundMessages: 0, activeConversations: 0,
            acceptedAiReplies: 0, acceptedHumanReplies: 0 });
        return channels.get(channel);
    };
    for (const row of all('SELECT DISTINCT channel FROM accounts ORDER BY channel')) channelRow(row.channel);
    for (const row of all(`SELECT a.channel,COUNT(*) AS inbound_messages,
            COUNT(DISTINCT m.conversation_id) AS active_conversations
        FROM messages m JOIN conversations c ON c.id=m.conversation_id
        JOIN accounts a ON a.id=c.account_id
        WHERE m.inbound_seq IS NOT NULL AND m.occurred_at>=? AND m.occurred_at<?
        GROUP BY a.channel`, from, to)) {
        const item = channelRow(row.channel);
        item.inboundMessages = row.inbound_messages;
        item.activeConversations = row.active_conversations;
    }
    for (const row of all(`SELECT channel,source,COUNT(*) AS replies
        FROM outbound_intents
        WHERE state='accepted' AND source IN ('ai','human') AND conversation_id IS NOT NULL
            AND completed_at>=? AND completed_at<?
        GROUP BY channel,source`, from, to)) {
        const item = channelRow(row.channel);
        if (row.source === 'ai') item.acceptedAiReplies = row.replies;
        if (row.source === 'human') item.acceptedHumanReplies = row.replies;
    }
    const byChannel = [...channels.values()].sort((left, right) => left.channel.localeCompare(right.channel));
    const metrics = byChannel.reduce((total, channel) => ({
        inboundMessages: total.inboundMessages + channel.inboundMessages,
        activeConversations: total.activeConversations + channel.activeConversations,
        acceptedAiReplies: total.acceptedAiReplies + channel.acceptedAiReplies,
        acceptedHumanReplies: total.acceptedHumanReplies + channel.acceptedHumanReplies
    }), { inboundMessages: 0, activeConversations: 0, acceptedAiReplies: 0, acceptedHumanReplies: 0 });
    const coverageStartAt = one('SELECT MIN(occurred_at) AS timestamp FROM messages WHERE inbound_seq IS NOT NULL').timestamp;
    return { period: { from, to, interval: '[from,to)' }, coverageStartAt, metrics, byChannel, snapshot: snapshot() };
}
function messagePage(input) {
    assertValid('Id', input.conversationId);
    const limit = input.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('INVALID_LIMIT');
    let rows;
    if (input.before) {
        assertValid('Timestamp', input.before.occurredAt); assertValid('Id', input.before.id);
        const beforeTime = new Date(input.before.occurredAt).toISOString();
        rows = all('SELECT payload FROM messages WHERE conversation_id=? AND (occurred_at<? OR (occurred_at=? AND id<?)) ORDER BY occurred_at DESC,id DESC LIMIT ?',
            input.conversationId, beforeTime, beforeTime, input.before.id, limit + 1);
    } else rows = all('SELECT payload FROM messages WHERE conversation_id=? ORDER BY occurred_at DESC,id DESC LIMIT ?', input.conversationId, limit + 1);
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).reverse().map(row => JSON.parse(row.payload));
    return { items, hasMore };
}
function searchMessages(input) {
    assertValid('Id', input?.conversationId);
    const limit = input.limit ?? 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('INVALID_LIMIT');
    const { match } = normalizeSearchQuery(input.query);
    const current = snapshot();
    if (input.expectedSnapshot) {
        assertValid('EventCursor', input.expectedSnapshot);
        if (input.expectedSnapshot.dataEpoch !== current.dataEpoch) fail('DATA_EPOCH_MISMATCH');
        if (input.expectedSnapshot.seq !== current.seq) fail('CURSOR_EXPIRED');
    }
    let rows;
    if (input.after) {
        assertValid('Timestamp', input.after.occurredAt);
        assertValid('Id', input.after.id);
        const afterTime = new Date(input.after.occurredAt).toISOString();
        rows = all(`SELECT m.payload,snippet(message_search,2,'','',' … ',12) AS snippet
            FROM message_search JOIN messages m ON m.rowid=message_search.rowid
            WHERE message_search MATCH ? AND message_search.conversation_id=?
                AND (m.occurred_at<? OR (m.occurred_at=? AND m.id<?))
            ORDER BY m.occurred_at DESC,m.id DESC LIMIT ?`,
        match, input.conversationId, afterTime, afterTime, input.after.id, limit + 1);
    } else {
        rows = all(`SELECT m.payload,snippet(message_search,2,'','',' … ',12) AS snippet
            FROM message_search JOIN messages m ON m.rowid=message_search.rowid
            WHERE message_search MATCH ? AND message_search.conversation_id=?
            ORDER BY m.occurred_at DESC,m.id DESC LIMIT ?`, match, input.conversationId, limit + 1);
    }
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const items = pageRows.map(row => ({ message: JSON.parse(row.payload), snippet: row.snippet.slice(0, 1024) }));
    const last = items.at(-1)?.message;
    return { items, hasMore, snapshot: current,
        nextPosition: hasMore && last ? { occurredAt: last.occurredAt, id: last.id } : null };
}
function messageByProviderId(input) {
    assertValid('Id', input?.conversationId);
    assertValid('ProviderMessageId', input?.providerMessageId);
    const row = one(`SELECT m.payload FROM messages m JOIN fingerprints f ON f.message_id=m.id
        WHERE m.conversation_id=? AND f.provider_id=? LIMIT 1`, input.conversationId, input.providerMessageId);
    return row ? JSON.parse(row.payload) : null;
}
function markRead(input) {
    assertValid('Id', input.conversationId); assertValid('Id', input.actorId);
    assertValid('Sequence', input.throughInboundSeq);
    const conversation = one('SELECT inbound_seq FROM conversations WHERE id=?', input.conversationId);
    if (!conversation) return null;
    const requested = BigInt(input.throughInboundSeq), latest = BigInt(conversation.inbound_seq);
    if (requested > latest) fail('INVALID_READ_CURSOR');
    const existing = one('SELECT through_inbound_seq FROM read_cursors WHERE actor_id=? AND conversation_id=?', input.actorId, input.conversationId);
    const next = requested > BigInt(existing?.through_inbound_seq ?? '0') ? requested : BigInt(existing?.through_inbound_seq ?? '0');
    if (!existing || next > BigInt(existing.through_inbound_seq)) {
        run(`INSERT INTO read_cursors(actor_id,conversation_id,through_inbound_seq,updated_at) VALUES(?,?,?,?)
            ON CONFLICT(actor_id,conversation_id) DO UPDATE SET through_inbound_seq=excluded.through_inbound_seq,updated_at=excluded.updated_at`,
        input.actorId, input.conversationId, String(next), new Date().toISOString());
    }
    return { throughInboundSeq: String(next) };
}
function attachmentTarget(input) {
    assertValid('Id', input?.messageId);
    const row = one(`SELECT m.payload,m.ingested_at,c.id conversation_id FROM messages m
        JOIN conversations c ON c.id=m.conversation_id WHERE m.id=?`, input.messageId);
    if (!row) return null;
    const message = JSON.parse(row.payload);
    if (!['audio','image','video','document'].includes(message.content?.type)) fail('ATTACHMENT_NOT_SUPPORTED');
    if (message.content.availability === 'available' && message.content.attachmentId) fail('ATTACHMENT_EXISTS');
    const expiresAt = new Date(Date.parse(row.ingested_at) + ATTACHMENT_RETENTION_MS).toISOString();
    if (expiresAt < new Date().toISOString()) fail('ATTACHMENT_EXPIRED');
    return { messageId: input.messageId, conversationId: row.conversation_id,
        contentType: message.content.type, ingestedAt: row.ingested_at, expiresAt };
}
function attachmentFromRow(row) {
    return { id: row.id, messageId: row.message_id, conversationId: row.conversation_id,
        fileName: row.file_name, contentType: row.content_type, size: row.size, sha256: row.sha256,
        capturedAt: row.captured_at, expiresAt: row.expires_at };
}
function attachment(input) {
    assertValid('Id', input?.id);
    const row = one(`SELECT a.id,a.message_id,a.file_name,a.content_type,a.size,a.sha256,a.captured_at,a.expires_at,
            c.id conversation_id
        FROM attachments a JOIN messages m ON m.id=a.message_id
        JOIN conversations c ON c.id=m.conversation_id
        WHERE a.id=? AND a.state='available'`, input.id);
    return row ? attachmentFromRow(row) : null;
}
function attachmentRegistry() {
    if (one('PRAGMA user_version').user_version < 12) return [];
    return all('SELECT id,size,sha256,state FROM attachments ORDER BY id');
}
function registerAttachment(input) {
    assertValid('Id', input?.id); assertValid('Id', input?.messageId);
    if (!Number.isInteger(input.size) || input.size < 1 || input.size > MAX_ATTACHMENT_BYTES) fail('ATTACHMENT_TOO_LARGE');
    if (typeof input.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(input.sha256)) fail('INVALID_ATTACHMENT_HASH');
    if (typeof input.contentType !== 'string' || input.contentType.length > 127
        || !/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/.test(input.contentType)) fail('INVALID_ATTACHMENT_CONTENT_TYPE');
    if (typeof input.fileName !== 'string' || !input.fileName.trim() || Buffer.byteLength(input.fileName) > 512
        || Array.from(input.fileName).some(character => character.codePointAt(0) <= 31 || character.codePointAt(0) === 127 || character === '/' || character === '\\')) {
        fail('INVALID_ATTACHMENT_FILE_NAME');
    }
    if (typeof input.capturedAt !== 'string' || !Number.isFinite(Date.parse(input.capturedAt))) fail('INVALID_ATTACHMENT_TIME');
    const now = new Date().toISOString();
    const row = one('SELECT payload,ingested_at,conversation_id FROM messages WHERE id=?', input.messageId);
    if (!row) fail('ATTACHMENT_MESSAGE_MISSING');
    const message = JSON.parse(row.payload);
    if (!['audio','image','video','document'].includes(message.content?.type)) fail('ATTACHMENT_NOT_SUPPORTED');
    if (message.content.availability === 'available' && message.content.attachmentId) fail('ATTACHMENT_EXISTS');
    const expiresAt = new Date(Date.parse(row.ingested_at) + ATTACHMENT_RETENTION_MS).toISOString();
    if (expiresAt < now) fail('ATTACHMENT_EXPIRED');
    run(`INSERT INTO attachments(id,message_id,file_name,content_type,size,sha256,captured_at,expires_at,state)
        VALUES(?,?,?,?,?,?,?,?, 'available')`, input.id, input.messageId, input.fileName, input.contentType,
    input.size, input.sha256, new Date(input.capturedAt).toISOString(), expiresAt);
    message.content = { ...message.content, availability: 'available', attachmentId: input.id };
    assertValid('Message', message);
    run('UPDATE messages SET payload=? WHERE id=?', JSON.stringify(message), input.messageId);
    const aggregate = String(BigInt(one('SELECT aggregate_version FROM conversations WHERE id=?', row.conversation_id).aggregate_version) + 1n);
    run('UPDATE conversations SET aggregate_version=? WHERE id=?', aggregate, row.conversation_id);
    const event = appendMessageEvent(message, aggregate, 'message.updated', now);
    return { status: 'stored', attachment: attachment({ id: input.id }), message, event };
}
function markAttachmentCaptureFailed(input) {
    assertValid('Id', input?.messageId);
    const row = one('SELECT payload FROM messages WHERE id=?', input.messageId);
    if (!row) return { status: 'missing' };
    const message = JSON.parse(row.payload);
    if (message.deletedAt || !['audio','image','video','document'].includes(message.content?.type)
        || message.content?.availability === 'available' || message.content?.availability === 'failed') return { status: 'unchanged' };
    message.content = { ...message.content, availability: 'failed' };
    assertValid('Message', message);
    const aggregate = String(BigInt(one('SELECT aggregate_version FROM conversations WHERE id=?', message.conversationId).aggregate_version) + 1n);
    run('UPDATE messages SET payload=? WHERE id=?', JSON.stringify(message), message.id);
    run('UPDATE conversations SET aggregate_version=? WHERE id=?', aggregate, message.conversationId);
    const event = appendMessageEvent(message, aggregate, 'message.updated', new Date().toISOString());
    return { status: 'updated', message, event };
}
function markAttachmentUnavailable(input) {
    assertValid('Id', input?.id);
    const row = one('SELECT id,message_id FROM attachments WHERE id=?', input.id);
    if (!row) return { status: 'missing' };
    if (row.state === 'delete_pending') return { status: 'pending_delete' };
    run("UPDATE attachments SET state='delete_pending' WHERE id=? AND state='available'", input.id);
    if (!row.message_id) return { status: 'pending_delete' };
    const stored = one('SELECT payload FROM messages WHERE id=?', row.message_id);
    if (!stored) return { status: 'pending_delete' };
    const message = JSON.parse(stored.payload);
    if (message.content?.attachmentId !== input.id) return { status: 'pending_delete' };
    const content = { ...message.content, availability: 'failed' };
    delete content.attachmentId;
    message.content = content;
    assertValid('Message', message);
    run('UPDATE messages SET payload=? WHERE id=?', JSON.stringify(message), row.message_id);
    const aggregate = String(BigInt(one('SELECT aggregate_version FROM conversations WHERE id=?', message.conversationId).aggregate_version) + 1n);
    run('UPDATE conversations SET aggregate_version=? WHERE id=?', aggregate, message.conversationId);
    const event = appendMessageEvent(message, aggregate, 'message.updated', new Date().toISOString());
    return { status: 'pending_delete', message, event };
}
function expireAttachment(input) {
    assertValid('Id', input?.id);
    const now = input.now ?? new Date().toISOString();
    assertValid('Timestamp', now);
    const row = one('SELECT id,message_id,expires_at,state FROM attachments WHERE id=?', input.id);
    if (!row) return { status: 'missing' };
    if (row.state !== 'available') return { status: 'pending_delete' };
    if (row.expires_at >= new Date(now).toISOString()) return { status: 'available' };
    run("UPDATE attachments SET state='delete_pending' WHERE id=? AND state='available'", input.id);
    if (!row.message_id) return { status: 'pending_delete' };
    const stored = one('SELECT payload FROM messages WHERE id=?', row.message_id);
    if (!stored) return { status: 'pending_delete' };
    const message = JSON.parse(stored.payload);
    if (message.content?.attachmentId !== input.id) return { status: 'pending_delete' };
    const content = { ...message.content, availability: 'expired' };
    delete content.attachmentId;
    message.content = content;
    assertValid('Message', message);
    run('UPDATE messages SET payload=? WHERE id=?', JSON.stringify(message), row.message_id);
    const aggregate = String(BigInt(one('SELECT aggregate_version FROM conversations WHERE id=?', message.conversationId).aggregate_version) + 1n);
    run('UPDATE conversations SET aggregate_version=? WHERE id=?', aggregate, message.conversationId);
    const event = appendMessageEvent(message, aggregate, 'message.updated', new Date(now).toISOString());
    return { status: 'pending_delete', message, event };
}
function pendingAttachmentDeletions(input = {}) {
    const limit = input.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) fail('INVALID_LIMIT');
    return all("SELECT id FROM attachments WHERE state='delete_pending' ORDER BY expires_at,id LIMIT ?", limit).map(row => row.id);
}
function finishAttachmentDeletion(input) {
    assertValid('Id', input?.id);
    return { deleted: run("DELETE FROM attachments WHERE id=? AND state='delete_pending'", input.id).changes === 1 };
}
function purge(input) {
    const now = input.now ?? new Date().toISOString();
    assertValid('Timestamp', now);
    const limit = input.limit ?? 1000;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) fail('INVALID_LIMIT');
    const cutoff = days => new Date(Date.parse(now) - days * 86400000).toISOString();
    run("UPDATE attachments SET state='delete_pending' WHERE state='available' AND expires_at<?", new Date(now).toISOString());
    const bodies = run('DELETE FROM messages WHERE id IN (SELECT id FROM messages WHERE ingested_at<? LIMIT ?)', cutoff(90), limit).changes;
    const events = run('DELETE FROM events WHERE seq IN (SELECT seq FROM events WHERE created_at<? LIMIT ?)', cutoff(7), limit).changes;
    const fingerprints = run('DELETE FROM fingerprints WHERE rowid IN (SELECT rowid FROM fingerprints WHERE ingested_at<? LIMIT ?)', cutoff(180), limit).changes;
    const assistantToolInvocations = run(`DELETE FROM assistant_tool_invocations WHERE invocation_key IN
        (SELECT invocation_key FROM assistant_tool_invocations WHERE created_at<? LIMIT ?)`, cutoff(180), limit).changes;
    const telegramAdminInbox = run(`DELETE FROM telegram_admin_inbox WHERE rowid IN
        (SELECT rowid FROM telegram_admin_inbox WHERE status IN ('completed','uncertain') AND received_at<? LIMIT ?)`,
    cutoff(180), limit).changes;
    const controlOperations = run(`DELETE FROM control_operations WHERE id IN
        (SELECT id FROM control_operations WHERE status IN ('completed','failed')
            AND COALESCE(completed_at,created_at)<? ORDER BY COALESCE(completed_at,created_at),id LIMIT ?)`,
    cutoff(180), limit).changes;
    const outboundExpired = run(`UPDATE outbound_intents SET state='rejected',error_code='OUTBOUND_INTENT_EXPIRED',
        updated_at=?,completed_at=? WHERE id IN (SELECT id FROM outbound_intents
        WHERE state='intent' AND created_at<? ORDER BY created_at,id LIMIT ?)`,
    now, now, cutoff(1), limit).changes;
    const outboundRedacted = run(`UPDATE outbound_intents SET destination='[redacted]',payload='{}',provider_result=NULL,
        control_snapshot=NULL,policy=CASE WHEN json_extract(policy,'$.handledThroughInboundSeq') IS NULL THEN NULL
            ELSE json_object('handledThroughInboundSeq',json_extract(policy,'$.handledThroughInboundSeq')) END,
        redacted_at=? WHERE id IN (SELECT id FROM outbound_intents
        WHERE state IN ('accepted','rejected','delivery_unknown') AND redacted_at IS NULL AND created_at<?
        ORDER BY created_at,id LIMIT ?)`, now, cutoff(OUTBOUND_RESULT_RETENTION_MS / 86400000), limit).changes;
    const outboundDeleted = run(`DELETE FROM outbound_intents WHERE id IN (SELECT id FROM outbound_intents
        WHERE state IN ('accepted','rejected') AND created_at<? ORDER BY created_at,id LIMIT ?)`,
    cutoff(OUTBOUND_IDEMPOTENCY_RETENTION_MS / 86400000), limit).changes;
    return { bodies, events, fingerprints, assistantToolInvocations, telegramAdminInbox,
        remaining: bodies === limit || events === limit || fingerprints === limit
            || assistantToolInvocations === limit || telegramAdminInbox === limit
            || controlOperations === limit
            || outboundExpired === limit || outboundRedacted === limit || outboundDeleted === limit,
        controlOperations, outboundExpired, outboundRedacted, outboundDeleted };
}
function eventPage(input) {
    const after = input.after ?? '0';
    assertValid('Sequence', after);
    const current = snapshot();
    const through = input.through ?? current.seq;
    assertValid('Sequence', through);
    const afterValue = BigInt(after), throughValue = BigInt(through), currentValue = BigInt(current.seq);
    if (afterValue > throughValue || throughValue > currentValue) fail('INVALID_EVENT_RANGE');
    const limit = input.limit ?? 1000;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) fail('INVALID_LIMIT');
    const oldestSeq = one('SELECT seq FROM events ORDER BY length(seq),seq LIMIT 1')?.seq ?? null;
    const items = all(`SELECT payload FROM events
        WHERE (length(seq)>length(?) OR (length(seq)=length(?) AND seq>?))
        AND (length(seq)<length(?) OR (length(seq)=length(?) AND seq<=?))
        ORDER BY length(seq),seq LIMIT ?`, after, after, after, through, through, through, limit)
        .map(row => JSON.parse(row.payload));
    return { items, snapshot: current, oldestSeq };
}
function dispatch(method, input) {
    if (workerData.readOnly && !READ_ONLY_METHODS.has(method)) fail('READ_ONLY_ARCHIVE');
    if (!workerData.readOnly && ['pendingResumeMessages','releaseControl'].includes(method)) expireResumeMetadata();
    switch (method) {
        case 'purge': return transaction(() => purge(input));
        case 'snapshot': return snapshot();
        case 'registerAccount': return transaction(() => registerAccount(input));
        case 'telegramCursor': return telegramCursor(input);
        case 'captureTelegramBatch': {
            if (!input || !Array.isArray(input.updates) || !input.updates.length) fail('INVALID_TELEGRAM_BATCH');
            return transaction(() => captureTelegramBatch(input));
        }
        case 'pendingTelegramAdminInbox': return pendingTelegramAdminInbox(input ?? {});
        case 'telegramAdminInboxStatus': return telegramAdminInboxStatus();
        case 'claimTelegramAdminInbox': return transaction(() => claimTelegramAdminInbox(input));
        case 'finishTelegramAdminInbox': return transaction(() => finishTelegramAdminInbox(input));
        case 'resolve': return transaction(() => resolve(input));
        case 'bindAlias': return transaction(() => bindAlias(input));
        case 'ingestBatch': {
            if (!Array.isArray(input) || !input.length || input.length > 1000) fail('INVALID_BATCH');
            return transaction(() => {
                const results = input.map(ingest);
                pruneRetainedEvents();
                return results;
            });
        }
        case 'updateTranscription': return transaction(() => updateTranscription(input));
        case 'editProviderMessage': return transaction(() => editProviderMessage(input));
        case 'deleteProviderMessage': return transaction(() => deleteProviderMessage(input));
        case 'pendingLegacyDispatches': return pendingLegacyDispatches(input);
        case 'pendingResumeMessages': return pendingResumeMessages(input);
        case 'shouldProcessArchivedInbound': return shouldProcessArchivedInbound(input);
        case 'markLegacyDispatched': return transaction(() => markLegacyDispatched(input));
        case 'retryLegacyDispatch': return transaction(() => retryLegacyDispatch(input));
        case 'controlState': return controlState(input);
        case 'clearAIContext': return transaction(() => clearAIContext(input));
        case 'writeControlState': return transaction(() => writeControlState(input));
        case 'releaseControl': return transaction(() => releaseControl(input));
        case 'beginControlTakeover': return transaction(() => beginControlTakeover(input));
        case 'completeControlTakeover': return transaction(() => completeControlTakeover(input));
        case 'controlOperation': return controlOperation(input);
        case 'pendingControlOperations': return pendingControlOperations();
        case 'controlTargets': return controlTargets(input);
        case 'controlByIdentity': return controlByIdentity(input);
        case 'beginOutboundIntent': return transaction(() => beginOutboundIntent(input));
        case 'claimOutboundIntent': return transaction(() => claimOutboundIntent(input));
        case 'finishOutboundIntent': return transaction(() => finishOutboundIntent(input));
        case 'outboundIntent': return outboundIntent(input);
        case 'outboundIntents': return outboundIntents(input ?? {});
        case 'outboundIntentMatchesPayload': return outboundIntentMatchesPayload(input);
        case 'assistantToolInvocation': return assistantToolInvocation(input);
        case 'assistantToolInvocations': return assistantToolInvocations(input ?? {});
        case 'recordAssistantToolInvocation': return transaction(() => recordAssistantToolInvocation(input));
        case 'reconcileOutboundIntent': return transaction(() => reconcileOutboundIntent(input));
        case 'reconcileConversationOutboundIntent': return transaction(() => reconcileConversationOutboundIntent(input));
        case 'controlPolicy': return controlPolicy();
        case 'writeControlPolicy': return transaction(() => writeControlPolicy(input));
        case 'controlAuthority': return controlAuthority();
        case 'controlImportStatus': return controlImportStatus(input ?? undefined);
        case 'controlImportEntries': return controlImportEntries(input);
        case 'beginControlImport': return transaction(() => beginControlImport(input));
        case 'stageControlImportBatch': return transaction(() => stageControlImportBatch(input));
        case 'verifyControlImport': return transaction(() => verifyControlImport(input));
        case 'setControlServiceReady': return transaction(() => setControlServiceReady(input));
        case 'startControlCutover': return transaction(() => startControlCutover(input));
        case 'applyControlCutoverBatch': return transaction(() => applyControlCutoverBatch(input));
        case 'finishControlCutover': return transaction(() => finishControlCutover(input));
        case 'rollbackControlCutoverBatch': return transaction(() => rollbackControlCutoverBatch(input));
        case 'finishControlRollback': return transaction(() => finishControlRollback(input));
        case 'conversation': assertValid('Id', input); return one('SELECT * FROM conversations WHERE id=?', input) ?? null;
        case 'conversations': return conversationPage(input);
        case 'conversationRows': return conversationRows(input);
        case 'countConversationsByProfile': return countConversationsByProfile(input);
        case 'conversationView': return conversationView(input);
        case 'conversationAddress': return conversationAddress(input);
        case 'accounts': return listAccounts();
        case 'summary': return summary(input);
        case 'messages': return page(input);
        case 'messagePage': return messagePage(input);
        case 'searchMessages': return searchMessages(input);
        case 'messageByProviderId': return messageByProviderId(input);
        case 'aiContext': return aiContext(input);
        case 'markRead': return transaction(() => markRead(input));
        case 'attachmentTarget': return attachmentTarget(input);
        case 'attachment': return attachment(input);
        case 'attachmentRegistry': return attachmentRegistry();
        case 'registerAttachment': return transaction(() => registerAttachment(input));
        case 'markAttachmentCaptureFailed': return transaction(() => markAttachmentCaptureFailed(input));
        case 'markAttachmentUnavailable': return transaction(() => markAttachmentUnavailable(input));
        case 'expireAttachment': return transaction(() => expireAttachment(input));
        case 'pendingAttachmentDeletions': return pendingAttachmentDeletions(input ?? {});
        case 'finishAttachmentDeletion': return transaction(() => finishAttachmentDeletion(input));
        case 'events': {
            const after = input.after ?? '0'; assertValid('Sequence', after);
            const limit = input.limit ?? 100;
            if (!Number.isInteger(limit) || limit < 1 || limit > 1000) fail('INVALID_LIMIT');
            return all('SELECT payload FROM events WHERE length(seq)>length(?) OR (length(seq)=length(?) AND seq>?) ORDER BY length(seq),seq LIMIT ?', after, after, after, limit).map(r => JSON.parse(r.payload));
        }
        case 'eventsPage': return eventPage(input ?? {});
        case 'diagnostics': return { ...snapshot(), messages: one('SELECT COUNT(*) n FROM messages').n,
            events: one('SELECT COUNT(*) n FROM events').n, quarantine: one('SELECT COUNT(*) n FROM quarantine').n,
            aliases: one('SELECT COUNT(*) n FROM aliases').n, provenance: one('SELECT COUNT(*) n FROM provenance').n,
            legacyDispatchPending: one("SELECT COUNT(*) n FROM legacy_dispatch WHERE status='pending'").n,
            legacyDispatchWaiting: one("SELECT COUNT(*) n FROM legacy_dispatch WHERE status='waiting'").n,
            telegramAdminInbox: telegramAdminInboxStatus(),
            integrity: one('PRAGMA integrity_check').integrity_check, foreignKeys: all('PRAGMA foreign_key_check').length };
        case 'recoveryCheckpoint': return recoveryCheckpoint();
        case 'pauseMaintenance': return pauseMaintenance();
        case 'backup': {
            if (typeof input !== 'string' || !path.isAbsolute(input)) fail('INVALID_BACKUP_PATH');
            // SQLite rejects an existing/nonempty target; never overwrite snapshots.
            if (fs.existsSync(input)) fail('BACKUP_EXISTS');
            run('VACUUM INTO ?', input); fs.chmodSync(input, 0o600); return snapshot();
        }
        case 'close':
            pauseMaintenance();
            db.close(); db = null; return true;
        default: fail('UNKNOWN_OPERATION');
    }
}
function committedEvents(method, value) {
    if (method === 'ingestBatch' && Array.isArray(value)) return value.map(result => result?.event).filter(Boolean);
    if (method === 'captureTelegramBatch' && Array.isArray(value?.results)) {
        return value.results.map(result => result?.result?.event).filter(Boolean);
    }
    if (['updateTranscription','editProviderMessage','deleteProviderMessage'].includes(method) && value?.event) return [value.event];
    if (['registerAttachment','markAttachmentCaptureFailed','markAttachmentUnavailable','expireAttachment'].includes(method) && value?.event) return [value.event];
    if (method === 'writeControlState' && value?.event) return [value.event];
    if (method === 'clearAIContext' && value?.event) return [value.event];
    if (method === 'writeControlPolicy' && value?.event) return [value.event];
    if (['beginControlTakeover','completeControlTakeover'].includes(method) && Array.isArray(value?.events)) return value.events;
    if (['applyControlCutoverBatch','rollbackControlCutoverBatch'].includes(method) && Array.isArray(value?.events)) return value.events;
    return [];
}
try {
    parentPort.postMessage({ ready: initialize() });
    parentPort.on('message', ({ id, method, input }) => {
        try {
            const value = dispatch(method, input);
            parentPort.postMessage({ id, value });
            // dispatch() commits each write transaction before returning. Publish
            // only those committed event rows, after the RPC result is queued.
            for (const event of committedEvents(method, value)) parentPort.postMessage({ committedEvent: event });
            if (method === 'close') parentPort.close();
        } catch (error) {
            parentPort.postMessage({ id, error: { code: error.code || 'ARCHIVE_OPERATION_FAILED' } });
        }
    });
} catch (error) {
    try { db?.close(); } catch { /* preserve initial failure */ }
    parentPort.postMessage({ startupError: { code: error.code || 'ARCHIVE_START_FAILED' } });
    parentPort.close();
}
