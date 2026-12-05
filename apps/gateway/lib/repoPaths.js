'use strict';

const path = require('node:path');

// Gateway code lives under apps/, while existing user data and credentials stay
// at the repository root until a separate, verified state migration is approved.
const REPO_ROOT = path.resolve(__dirname, '../../..');
const GATEWAY_STATE_DIR = path.join(REPO_ROOT, 'gateway');
const BRAIN_STATE_DIR = path.join(REPO_ROOT, 'brain');

const defaults = {
    SDK_AUTH_DIR: ['auth_info_baileys'],
    SDK_CONTACTS_DB_PATH: ['contacts_db.json'],
    SDK_SETTINGS_DB_PATH: ['settings_db.json'],
    SDK_BROADCAST_DB_PATH: ['broadcast_db.json'],
    SDK_CONVERSATIONS_DB_PATH: ['data', 'conversations.db'],
    SDK_ATTACHMENT_DIR: ['data', 'attachments'],
    SDK_MESSAGE_QUEUE_PATH: ['queue', 'pending_messages.jsonl'],
    SDK_ADMIN_WEB_LOG_GATEWAY: ['logs'],
    SDK_GATEWAY_LOCK_PATH: ['.gateway.lock'],
    SDK_CONFIG_STORE_PATH: ['data', 'config-store.json']
};

/** @param {keyof typeof defaults} name */
function gatewayStatePath(name, env = process.env, gatewayRoot = GATEWAY_STATE_DIR) {
    return env[name] || path.join(gatewayRoot, ...defaults[name]);
}

module.exports = { REPO_ROOT, GATEWAY_STATE_DIR, BRAIN_STATE_DIR, gatewayStatePath };
