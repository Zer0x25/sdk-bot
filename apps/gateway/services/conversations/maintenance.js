// @ts-check
'use strict';

// Mantenimiento del archive (dominio extraído de worker.js): purga por retención,
// diagnóstico y backup. Recibe helpers SQL, `snapshot`, `telegramAdminInboxStatus`,
// `fs`/`path`, validación y los límites de retención por inyección.

function createMaintenanceStore(deps) {
    const {
        assertValid, one, run, all, fail, snapshot, telegramAdminInboxStatus, fs, path,
        outboundResultRetentionMs, outboundIdempotencyRetentionMs
    } = deps;

    function purge(input) {
        const now = input.now ?? new Date().toISOString();
        assertValid('Timestamp', now);
        const limit = input.limit ?? 1000;
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000) fail('INVALID_LIMIT');
        const cutoff = days => new Date(Date.parse(now) - days * 86400000).toISOString();
        run("UPDATE attachments SET state='delete_pending' WHERE state='available' AND expires_at<?", new Date(now).toISOString());
        // F11.3: antes de borrar los cuerpos, capturar que fuentes quedan
        // no resolubles por alcance, para que el gateway las declare al
        // brain y los hechos queden marcados `expired` (no se borran).
        const expiringRows = all(`SELECT m.id AS messageId, c.account_id AS accountId, c.contact_id AS contactId
            FROM messages m JOIN conversations c ON c.id=m.conversation_id
            WHERE m.ingested_at<? AND c.account_id IS NOT NULL AND c.contact_id IS NOT NULL
            ORDER BY m.ingested_at,m.id LIMIT ?`, cutoff(90), limit);
        const expiredByScope = new Map();
        for (const row of expiringRows) {
            const scopeId = `${row.accountId}|${row.contactId}`;
            let group = expiredByScope.get(scopeId);
            if (!group) {
                group = { accountId: row.accountId, contactId: row.contactId, messageIds: [] };
                expiredByScope.set(scopeId, group);
            }
            group.messageIds.push(row.messageId);
        }
        const expiredEvidence = [...expiredByScope.values()];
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
            ORDER BY created_at,id LIMIT ?)`, now, cutoff(outboundResultRetentionMs / 86400000), limit).changes;
        const outboundDeleted = run(`DELETE FROM outbound_intents WHERE id IN (SELECT id FROM outbound_intents
            WHERE state IN ('accepted','rejected') AND created_at<? ORDER BY created_at,id LIMIT ?)`,
        cutoff(outboundIdempotencyRetentionMs / 86400000), limit).changes;
        return { bodies, events, fingerprints, assistantToolInvocations, telegramAdminInbox,
            ...(expiredEvidence.length ? { expiredEvidence } : {}),
            remaining: bodies === limit || events === limit || fingerprints === limit
                || assistantToolInvocations === limit || telegramAdminInbox === limit
                || controlOperations === limit
                || outboundExpired === limit || outboundRedacted === limit || outboundDeleted === limit,
            controlOperations, outboundExpired, outboundRedacted, outboundDeleted };
    }
    function diagnostics() {
        return { ...snapshot(), messages: one('SELECT COUNT(*) n FROM messages').n,
            events: one('SELECT COUNT(*) n FROM events').n, quarantine: one('SELECT COUNT(*) n FROM quarantine').n,
            aliases: one('SELECT COUNT(*) n FROM aliases').n, provenance: one('SELECT COUNT(*) n FROM provenance').n,
            legacyDispatchPending: one("SELECT COUNT(*) n FROM legacy_dispatch WHERE status='pending'").n,
            legacyDispatchWaiting: one("SELECT COUNT(*) n FROM legacy_dispatch WHERE status='waiting'").n,
            telegramAdminInbox: telegramAdminInboxStatus(),
            integrity: one('PRAGMA integrity_check').integrity_check, foreignKeys: all('PRAGMA foreign_key_check').length };
    }
    function backup(input) {
        if (typeof input !== 'string' || !path.isAbsolute(input)) fail('INVALID_BACKUP_PATH');
        // SQLite rejects an existing/nonempty target; never overwrite snapshots.
        if (fs.existsSync(input)) fail('BACKUP_EXISTS');
        run('VACUUM INTO ?', input); fs.chmodSync(input, 0o600); return snapshot();
    }

    return { purge, diagnostics, backup };
}

module.exports = { createMaintenanceStore };