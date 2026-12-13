// @ts-check
'use strict';

// Metadatos de adjuntos del archive (dominio extraído de worker.js).
//
// Mantiene la fila en `attachments` y la disponibilidad del mensaje; el blob en
// disco vive en ./attachments.js (otro módulo). Recibe sus dependencias (helpers
// SQL, validación de contratos y creador de eventos) para no acoplarse al ciclo
// de vida del worker ni a su variable `db`.

function createAttachmentMetaStore(deps) {
    const {
        assertValid, one, run, all, fail, appendMessageEvent,
        maxAttachmentBytes, attachmentRetentionMs
    } = deps;

    function attachmentTarget(input) {
        assertValid('Id', input?.messageId);
        const row = one(`SELECT m.payload,m.ingested_at,c.id conversation_id FROM messages m
            JOIN conversations c ON c.id=m.conversation_id WHERE m.id=?`, input.messageId);
        if (!row) return null;
        const message = JSON.parse(row.payload);
        if (!['audio','image','video','document'].includes(message.content?.type)) fail('ATTACHMENT_NOT_SUPPORTED');
        if (message.content.availability === 'available' && message.content.attachmentId) fail('ATTACHMENT_EXISTS');
        const expiresAt = new Date(Date.parse(row.ingested_at) + attachmentRetentionMs).toISOString();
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
        if (!Number.isInteger(input.size) || input.size < 1 || input.size > maxAttachmentBytes) fail('ATTACHMENT_TOO_LARGE');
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
        const expiresAt = new Date(Date.parse(row.ingested_at) + attachmentRetentionMs).toISOString();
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

    return {
        attachmentTarget, attachment, attachmentRegistry, registerAttachment,
        markAttachmentCaptureFailed, markAttachmentUnavailable, expireAttachment,
        pendingAttachmentDeletions, finishAttachmentDeletion
    };
}

module.exports = { createAttachmentMetaStore };