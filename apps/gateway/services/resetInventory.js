// Validation-only prototype. It never deletes or authorizes a later deletion:
// path checks alone cannot exclude rename/symlink races between check and use.
const fs = require('node:fs');
const path = require('node:path');
const { GATEWAY_STATE_DIR } = require('../lib/repoPaths');

const ENTRIES = Object.freeze([
    ['auth_info_baileys', 'dir'], ['contacts_db.json', 'file'], ['settings_db.json', 'file'],
    ['broadcast_db.json', 'file'], ['data/conversations.db', 'file'],
    ['data/conversations.db-wal', 'file'], ['data/conversations.db-shm', 'file'],
    ['data/attachments', 'dir'], ['queue/pending_messages.jsonl', 'file'], ['logs', 'dir']
]);
function invalid(code) { return Object.assign(new Error(code), { code }); }
function overlaps(a, b) { return a === b || a.startsWith(b + path.sep) || b.startsWith(a + path.sep); }
function noSymlinkComponents(target) {
    let current = path.parse(target).root;
    for (const part of target.slice(current.length).split(path.sep).filter(Boolean)) {
        current = path.join(current, part);
        let stat;
        try { stat = fs.lstatSync(current); } catch (err) { if (err.code === 'ENOENT') continue; throw err; }
        if (stat.isSymbolicLink()) throw invalid('RESET_SYMLINK');
    }
}
function inspectTree(target, protectedInodes) {
    let stat;
    try { stat = fs.lstatSync(target); } catch (err) { if (err.code === 'ENOENT') return; throw err; }
    if (stat.isSymbolicLink()) throw invalid('RESET_SYMLINK');
    if (protectedInodes.has(`${stat.dev}:${stat.ino}`)) throw invalid('RESET_PROTECTED_INODE');
    if (stat.isDirectory()) for (const name of fs.readdirSync(target)) inspectTree(path.join(target, name), protectedInodes);
}
function inspectGatewayResetInventory({ gatewayRoot, brainMemory, brainProviders, gatewayLock, brainLock, resetJournalPath }) {
    const journalPath = resetJournalPath === undefined
        ? process.env.SDK_RESET_JOURNAL_PATH || path.join(GATEWAY_STATE_DIR, '.reset-journal.json')
        : resetJournalPath;
    if (![gatewayRoot, brainMemory, brainProviders, gatewayLock, brainLock, journalPath].every(value => typeof value === 'string' && path.isAbsolute(value))) throw invalid('RESET_PATH_INVALID');
    const root = path.resolve(gatewayRoot);
    if (root === path.parse(root).root) throw invalid('RESET_PATH_INVALID');
    const protectedPaths = [brainMemory, `${brainMemory}-wal`, `${brainMemory}-shm`, brainProviders, gatewayLock, `${gatewayLock}.guard`, brainLock, journalPath,
        path.join(path.dirname(journalPath), '.reset-journal.lock')].map(value => path.resolve(value));
    noSymlinkComponents(root);
    for (const p of protectedPaths) noSymlinkComponents(p);
    const protectedInodes = new Set();
    for (const p of protectedPaths) {
        try { const s = fs.lstatSync(p); protectedInodes.add(`${s.dev}:${s.ino}`); }
        catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
    return ENTRIES.map(([relative, kind]) => {
        const target = path.join(root, relative);
        if (protectedPaths.some(p => overlaps(target, p))) throw invalid('RESET_PROTECTED_PATH');
        noSymlinkComponents(target);
        inspectTree(target, protectedInodes);
        return { relative, kind, path: target };
    });
}
module.exports = { inspectGatewayResetInventory };
