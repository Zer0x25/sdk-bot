'use strict';

/**
 * Drill de backup/restore del archivo de conversaciones (F11 operación).
 *
 * Toma un snapshot consistente con VACUUM INTO sobre la DB abierta en solo
 * lectura, verifica integridad y conteos, y simula la restauración copiando
 * el snapshot a otro temporal y re-verificando. Nunca escribe en la DB viva:
 * el snapshot es un archivo aparte en el directorio temporal del proceso.
 *
 * Uso: npm run ops:backup-drill [-- --db /ruta/conversations.db]
 *      (sin --db usa SDK_CONVERSATIONS_DB_PATH o la ruta por defecto del repo)
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { gatewayStatePath } = require('../lib/repoPaths');

const CORE_TABLES = ['conversations', 'messages', 'conversation_events', 'channel_accounts'];

function resolveSourcePath(argv) {
    const flagIndex = argv.indexOf('--db');
    const sourceIndex = argv.indexOf('--source');
    const flagged = flagIndex >= 0 ? argv[flagIndex + 1] : sourceIndex >= 0 ? argv[sourceIndex + 1] : null;
    return flagged || gatewayStatePath('SDK_CONVERSATIONS_DB_PATH');
}

function tableCounts(db) {
    const present = new Set(db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table'"
    ).all().map(row => row.name));
    const counts = {};
    for (const table of CORE_TABLES) {
        if (present.has(table)) counts[table] = db.prepare(`SELECT count(*) AS n FROM "${table}"`).get().n;
    }
    return counts;
}

function integrityOk(db) {
    const row = db.prepare('PRAGMA integrity_check').get();
    return row && row.integrity_check === 'ok';
}

function drill(sourcePath) {
    if (!fs.existsSync(sourcePath)) {
        throw Object.assign(new Error(`DB source not found: ${sourcePath}`), { code: 'BACKUP_SOURCE_MISSING' });
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-bot-backup-drill-'));
    const snapshotPath = path.join(dir, 'snapshot.db');
    const restoredPath = path.join(dir, 'restored.db');
    try {
        const source = new DatabaseSync(sourcePath, { readOnly: true });
        try {
            source.prepare('VACUUM INTO ?').run(snapshotPath);
        } finally {
            source.close();
        }
        const snapshot = new DatabaseSync(snapshotPath, { readOnly: true });
        let tables;
        let snapshotIntegrity;
        try {
            snapshotIntegrity = integrityOk(snapshot);
            tables = tableCounts(snapshot);
        } finally {
            snapshot.close();
        }
        if (!snapshotIntegrity) {
            throw Object.assign(new Error('Snapshot integrity_check failed'), { code: 'BACKUP_INTEGRITY_FAILED' });
        }
        fs.copyFileSync(snapshotPath, restoredPath);
        const restored = new DatabaseSync(restoredPath, { readOnly: true });
        let restoreOk = false;
        try {
            restoreOk = integrityOk(restored)
                && JSON.stringify(tableCounts(restored)) === JSON.stringify(tables);
        } finally {
            restored.close();
        }
        if (!restoreOk) {
            throw Object.assign(new Error('Restored copy does not match snapshot'), { code: 'BACKUP_RESTORE_MISMATCH' });
        }
        return {
            source: path.basename(sourcePath),
            snapshotBytes: fs.statSync(snapshotPath).size,
            integrity: 'ok',
            tables,
            restoreOk: true,
        };
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

function main() {
    try {
        const summary = drill(resolveSourcePath(process.argv.slice(2)));
        process.stdout.write(`${JSON.stringify(summary)}\n`);
    } catch (error) {
        process.stderr.write(`${JSON.stringify({ error: error.code || 'BACKUP_DRILL_FAILED', message: error.message })}\n`);
        process.exitCode = 1;
    }
}

if (require.main === module) main();

module.exports = { drill, resolveSourcePath, tableCounts, CORE_TABLES };
