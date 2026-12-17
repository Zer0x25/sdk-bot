'use strict';

const path = require('node:path');
const { BRAIN_STATE_DIR, GATEWAY_STATE_DIR, gatewayStatePath } = require('../lib/repoPaths');
const { getResolvedResetJournalStore } = require('./resolvedResetJournal');
const { createResetWipeBridge } = require('./resetWipeBridge');

const HELPER_PATH = '/usr/local/libexec/sdk-bot/reset-wipe-linux';
const INVENTORY_ENV_KEYS = [
    'NODE_ENV',
    'SDK_AUTH_DIR',
    'SDK_CONTACTS_DB_PATH',
    'SDK_SETTINGS_DB_PATH',
    'SDK_BROADCAST_DB_PATH',
    'SDK_CONVERSATIONS_DB_PATH',
    'SDK_ATTACHMENT_DIR',
    'SDK_MESSAGE_QUEUE_PATH',
    'SDK_ADMIN_WEB_LOG_GATEWAY'
];

function isWithin(parent, candidate) {
    const relative = path.relative(parent, candidate);
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function pickInventoryEnvironment(env, journalPath) {
    const result = {};
    for (const key of INVENTORY_ENV_KEYS) {
        if (env[key] !== undefined) result[key] = env[key];
    }
    result.SDK_RESET_JOURNAL_PATH = journalPath;
    return result;
}

function resolveRuntimeResetWipeConfig({
    journal,
    env = process.env,
    gatewayRoot = GATEWAY_STATE_DIR,
    brainRoot = env.SDK_BRAIN_STATE_DIR || BRAIN_STATE_DIR,
    helperPath = HELPER_PATH
}) {
    const store = getResolvedResetJournalStore(journal);
    if (!store) throw Object.assign(new Error('RESET_WIPE_CONFIG_UNAVAILABLE'), { code: 'RESET_WIPE_CONFIG_UNAVAILABLE' });

    const stateRoot = path.dirname(store.filename);
    const gatewayLogsPath = env.SDK_ADMIN_WEB_LOG_GATEWAY || path.join(gatewayRoot, 'logs');
    const canonicalGatewayLogs = path.isAbsolute(gatewayLogsPath)
        && path.normalize(gatewayLogsPath) === gatewayLogsPath;
    const gatewayLogsRoot = canonicalGatewayLogs && !isWithin(stateRoot, gatewayLogsPath)
        ? gatewayLogsPath : undefined;

    const inventory = {
        env: pickInventoryEnvironment(env, store.filename),
        gatewayRoot,
        stateRoot,
        gatewayLogsRoot,
        gatewayLock: gatewayStatePath('SDK_GATEWAY_LOCK_PATH', env, gatewayRoot),
        brainRoot,
        brainMemory: env.BRAIN_MEMORY_DB || path.join(brainRoot, 'memory.db'),
        brainProviders: env.BRAIN_PROVIDERS_CONFIG_PATH || path.join(brainRoot, 'ai_providers.json'),
        brainPersona: env.BRAIN_PERSONA_CONFIG_PATH || path.join(brainRoot, 'persona_policy.json'),
        brainPersonaOverrides: env.BRAIN_PERSONA_OVERRIDES_PATH || path.join(brainRoot, 'persona_contact_overrides.json'),
        brainLock: env.SDK_BRAIN_LOCK_PATH || path.join(brainRoot, '.brain.lock'),
        brainProfiles: env.SDK_BRAIN_PROFILES_DIR || path.join(brainRoot, 'profiles'),
        brainLogs: env.SDK_ADMIN_WEB_LOG_BRAIN || path.join(brainRoot, 'logs')
    };

    return { inventory, helperPath };
}

function createRuntimeResetWipe({ journal, instance, logWriter, ...options }) {
    const { inventory, helperPath } = resolveRuntimeResetWipeConfig({ journal, ...options });
    return createResetWipeBridge({ journal, instance, inventory, helperPath, logWriter });
}

module.exports = { HELPER_PATH, createRuntimeResetWipe, resolveRuntimeResetWipeConfig };
