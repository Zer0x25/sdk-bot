// Validation-only inventory. Path inspection does not authorize a later deletion.
const fs = require('node:fs');
const path = require('node:path');
const { BRAIN_STATE_DIR, GATEWAY_STATE_DIR, gatewayStatePath } = require('../lib/repoPaths');
const { isGatewayLogFile } = require('./resetLogWriter');

function invalid(code) {
    throw Object.assign(new Error(code), { code });
}

function absolutePath(value) {
    if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')
        || path.resolve(value) !== value || value === path.parse(value).root) {
        invalid('RESET_PATH_INVALID');
    }
    return value;
}

function within(parent, child) { return child.startsWith(parent + path.sep); }
function overlaps(a, b) { return a === b || within(a, b) || within(b, a); }

function statIfPresent(target) {
    try { return fs.lstatSync(target); }
    catch (error) {
        if (error.code === 'ENOENT') return undefined;
        throw error;
    }
}

function readDirectoryIfPresent(target) {
    try { return fs.readdirSync(target); }
    catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
    }
}

function noSymlinkComponents(target) {
    let current = path.parse(target).root;
    for (const part of target.slice(current.length).split(path.sep)) {
        current = path.join(current, part);
        const stat = statIfPresent(current);
        if (stat?.isSymbolicLink()) invalid('RESET_SYMLINK');
        if (stat && current !== target && !stat.isDirectory()) invalid('RESET_PATH_TYPE');
    }
}

function inspectTree(target, protectedInodes, expectedKind) {
    const stat = statIfPresent(target);
    if (!stat) return;
    if (stat.isSymbolicLink()) invalid('RESET_SYMLINK');
    if (protectedInodes.has(`${stat.dev}:${stat.ino}`)) invalid('RESET_PROTECTED_INODE');
    if (stat.isDirectory() && expectedKind !== 'file') {
        for (const name of fs.readdirSync(target)) inspectTree(path.join(target, name), protectedInodes);
    } else if (!stat.isFile() || expectedKind === 'dir') {
        invalid('RESET_PATH_TYPE');
    } else if (stat.nlink > 1) {
        invalid('RESET_HARDLINK');
    }
}

/**
 * stateRoot and gatewayLogsRoot come from the trusted deployment layout, never
 * from a candidate path. Brain paths must reflect the Brain process' own config.
 */
function planGatewayResetInventory({
    env = process.env,
    gatewayRoot = GATEWAY_STATE_DIR,
    stateRoot = gatewayRoot,
    gatewayLogsRoot,
    brainRoot = BRAIN_STATE_DIR,
    brainMemory,
    brainProviders,
    brainPersona = path.join(brainRoot, 'persona_policy.json'),
    brainPersonaOverrides = env.BRAIN_PERSONA_OVERRIDES_PATH || path.join(brainRoot, 'persona_contact_overrides.json'),
    brainLock,
    brainProfiles = path.join(brainRoot, 'profiles'),
    brainLogs = path.join(brainRoot, 'logs'),
    gatewayLock = gatewayStatePath('SDK_GATEWAY_LOCK_PATH', env, gatewayRoot),
    resetJournalPath = env.SDK_RESET_JOURNAL_PATH
}) {
    [gatewayRoot, stateRoot, brainRoot].forEach(absolutePath);
    if (gatewayLogsRoot !== undefined) absolutePath(gatewayLogsRoot);
    const configured = key => gatewayStatePath(key, env, gatewayRoot);
    const database = configured('SDK_CONVERSATIONS_DB_PATH');
    const contacts = configured('SDK_CONTACTS_DB_PATH');
    const broadcasts = configured('SDK_BROADCAST_DB_PATH');
    const queue = configured('SDK_MESSAGE_QUEUE_PATH');
    const logs = configured('SDK_ADMIN_WEB_LOG_GATEWAY');
    const separateLogsRoot = logs === gatewayLogsRoot ? gatewayLogsRoot : undefined;
    if (gatewayLogsRoot !== undefined && (!separateLogsRoot || overlaps(stateRoot, separateLogsRoot))) {
        invalid('RESET_PATH_OUTSIDE_ROOT');
    }
    if (env.NODE_ENV === 'production' && !resetJournalPath) invalid('RESET_JOURNAL_UNCONFIGURED');
    const journal = absolutePath(resetJournalPath === undefined
        ? path.join(gatewayRoot, '.reset-journal.json') : resetJournalPath);
    const protectedPaths = [
        brainMemory, `${brainMemory}-wal`, `${brainMemory}-shm`, `${brainMemory}-journal`, brainProviders,
        brainPersona, brainPersonaOverrides, brainLock, brainProfiles, brainLogs, path.join(brainRoot, '.env'),
        gatewayLock, `${gatewayLock}.guard`, path.join(gatewayRoot, '.env'),
        path.join(gatewayRoot, 'panel', '.env'), journal,
        path.join(path.dirname(journal), '.reset-journal.lock'),
        path.join(stateRoot, '.reset-wipe')
    ].map(absolutePath);
    if (separateLogsRoot) {
        if (protectedPaths.some(file => overlaps(separateLogsRoot, file))) invalid('RESET_PROTECTED_PATH');
        protectedPaths.push(path.join(separateLogsRoot, '.reset-wipe'));
    }

    const candidates = [
        [configured('SDK_AUTH_DIR'), 'dir'],
        [contacts, 'file'], [`${contacts}.tmp`, 'file'],
        [configured('SDK_SETTINGS_DB_PATH'), 'file'],
        [broadcasts, 'file'], [`${broadcasts}.tmp`, 'file'],
        [database, 'file'], [`${database}-wal`, 'file'], [`${database}-shm`, 'file'], [`${database}-journal`, 'file'],
        [configured('SDK_ATTACHMENT_DIR'), 'dir'],
        [queue, 'file'], [`${queue}.tmp`, 'file']
    ];

    const entries = [];
    function addEntry(target, kind, separateRoot) {
        absolutePath(target);
        const root = separateRoot ?? stateRoot;
        if (!within(root, target)) invalid('RESET_PATH_OUTSIDE_ROOT');
        if (protectedPaths.some(file => overlaps(target, file))) invalid('RESET_PROTECTED_PATH');
        if (entries.some(entry => overlaps(target, entry.path))) invalid('RESET_PATH_OVERLAP');
        entries.push({ kind, path: target, root, relative: path.relative(root, target) || '.' });
    }
    for (const [target, kind] of candidates) addEntry(target, kind);

    for (const root of new Set([stateRoot, separateLogsRoot].filter(Boolean))) {
        noSymlinkComponents(root);
        if (!statIfPresent(root)?.isDirectory()) invalid('RESET_PATH_TYPE');
    }
    if (separateLogsRoot) {
        for (const name of fs.readdirSync(separateLogsRoot).sort()) {
            if (isGatewayLogFile(name)) addEntry(path.join(separateLogsRoot, name), 'file', separateLogsRoot);
        }
    } else {
        addEntry(logs, 'dir');
    }

    const queueParent = path.dirname(queue);
    noSymlinkComponents(queueParent);
    const archivePrefix = `${path.basename(queue)}.legacy-`;
    const archiveSuffix = /^\d+-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.jsonl$/;
    for (const name of readDirectoryIfPresent(queueParent).sort()) {
        if (name.startsWith(archivePrefix) && archiveSuffix.test(name.slice(archivePrefix.length))) {
            addEntry(path.join(queueParent, name), 'file');
        }
    }

    const protectedInodes = new Set();
    for (const target of protectedPaths) {
        noSymlinkComponents(target);
        const stat = statIfPresent(target);
        if (stat) protectedInodes.add(`${stat.dev}:${stat.ino}`);
    }
    if (separateLogsRoot) {
        const rootStat = fs.lstatSync(separateLogsRoot);
        if (protectedInodes.has(`${rootStat.dev}:${rootStat.ino}`)) invalid('RESET_PROTECTED_INODE');
    }
    for (const entry of entries) {
        noSymlinkComponents(entry.path);
        inspectTree(entry.path, protectedInodes, entry.kind);
    }
    return { entries, protectedPaths };
}

function inspectGatewayResetInventory(options) {
    return planGatewayResetInventory(options).entries;
}

module.exports = { inspectGatewayResetInventory, planGatewayResetInventory };
