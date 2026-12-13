// @ts-check
'use strict';

// Lectura de conversaciones del archive (dominio extraído de worker.js).
//
// Solo lectura; recibe helpers SQL, `snapshot` y validación por inyección para no
// acoplarse a la variable `db` del worker.

function createConversationQuery(deps) {
    const { assertValid, snapshot, one, all, fail } = deps;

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

    return {
        conversationPage, countConversationsByProfile, conversationRows,
        conversationView, conversationAddress, listAccounts, summary
    };
}

module.exports = { createConversationQuery };