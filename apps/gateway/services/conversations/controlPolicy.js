// @ts-check
'use strict';

// Política y autoridad de control del archive (dominio extraído de worker.js).
//
// Recibe helpers SQL, `snapshot`, validación y `pruneRetainedEvents` por
// inyección para no acoplarse a la variable `db` del worker.

function createControlPolicy(deps) {
    const { assertValid, one, run, fail, snapshot, pruneRetainedEvents } = deps;

    function controlPolicy() {
        const row = one('SELECT * FROM control_policy WHERE id=1');
        return { globalMode: row.global_mode, globalProfileKey: row.global_profile_key,
            policyVersion: row.policy_version, requiresReview: row.requires_review === 1, reviewReason: row.review_reason };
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
    function controlAuthority() {
        const row = one('SELECT mode,migration_id,service_ready,changed_at FROM control_authority WHERE id=1');
        return { mode: row.mode, migrationId: row.migration_id, serviceReady: row.service_ready === 1, changedAt: row.changed_at };
    }

    return { controlPolicy, writeControlPolicy, controlAuthority };
}

module.exports = { createControlPolicy };