'use strict';

const path = require('node:path');
const { GATEWAY_STATE_DIR } = require('./repoPaths');

const defaults = {
    SDK_AUTH_DIR: ['auth_info_baileys'],
    SDK_CONTACTS_DB_PATH: ['contacts_db.json'],
    SDK_SETTINGS_DB_PATH: ['settings_db.json'],
    SDK_BROADCAST_DB_PATH: ['broadcast_db.json'],
    SDK_CONVERSATIONS_DB_PATH: ['data', 'conversations.db'],
    SDK_ATTACHMENT_DIR: ['data', 'attachments'],
    SDK_MESSAGE_QUEUE_PATH: ['queue', 'pending_messages.jsonl'],
    SDK_ADMIN_WEB_LOG_GATEWAY: ['logs'],
    SDK_GATEWAY_LOCK_PATH: ['.gateway.lock']
};

/** @param {keyof typeof defaults} name */
function gatewayStatePath(name, env = process.env, gatewayRoot = GATEWAY_STATE_DIR) {
    return env[name] || path.join(gatewayRoot, ...defaults[name]);
}

module.exports = { gatewayStatePath };
