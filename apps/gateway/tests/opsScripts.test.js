'use strict';

// Tests de los scripts de operacion (F11): drill de backup y health-check.
// Fixtures temporales con node:sqlite; nunca tocan la DB operativa.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const GATEWAY_ROOT = path.resolve(__dirname, '..');

function makeFixtureDb() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-bot-ops-test-'));
    const dbPath = path.join(dir, 'conversations.db');
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE conversations (id TEXT PRIMARY KEY)');
    db.exec('CREATE TABLE messages (id TEXT PRIMARY KEY)');
    db.exec("INSERT INTO conversations VALUES ('c1'), ('c2')");
    db.exec("INSERT INTO messages VALUES ('m1')");
    db.close();
    return { dir, dbPath };
}

function runScript(script, args, env) {
    return spawnSync(process.execPath, [path.join(GATEWAY_ROOT, 'scripts', script), ...args], {
        cwd: GATEWAY_ROOT,
        env: { ...process.env, SDK_BOT_TEST: '1', ...env },
        encoding: 'utf8',
        timeout: 30000,
    });
}

test('backup-drill: snapshot integro y restore simulado con conteos iguales', () => {
    const { dir, dbPath } = makeFixtureDb();
    try {
        const result = runScript('backup-drill.js', ['--db', dbPath], {});
        assert.equal(result.status, 0, result.stderr);
        const summary = JSON.parse(result.stdout.trim());
        assert.equal(summary.integrity, 'ok');
        assert.equal(summary.restoreOk, true);
        assert.deepEqual(summary.tables, { conversations: 2, messages: 1 });
        assert.ok(summary.snapshotBytes > 0);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('backup-drill: fixture corrupta sale con codigo != 0', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-bot-ops-test-'));
    const dbPath = path.join(dir, 'broken.db');
    fs.writeFileSync(dbPath, 'esto no es una base sqlite');
    try {
        const result = runScript('backup-drill.js', ['--db', dbPath], {});
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /BACKUP|error/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});


function runScriptAsync(script, args, env) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [path.join(GATEWAY_ROOT, 'scripts', script), ...args], {
            cwd: GATEWAY_ROOT,
            env: { ...process.env, SDK_BOT_TEST: '1', ...env },
        });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
        child.stdout.on('data', chunk => { stdout += chunk; });
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.on('error', reject);
        child.on('close', (status) => {
            clearTimeout(timer);
            resolve({ status, stdout, stderr });
        });
    });
}

async function withHealthServer(fn) {
    const server = http.createServer((req, res) => {
        if (req.url === '/health') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end('{"status":"ok"}');
        } else {
            res.writeHead(404);
            res.end();
        }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        return await fn(server.address().port);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
}

test('health-check: brain y STT sanos -> ok true y exit 0', async () => {
    const { dir, dbPath } = makeFixtureDb();
    try {
        await withHealthServer(async (port) => {
            const base = `http://127.0.0.1:${port}`;
            const result = await runScriptAsync('health-check.js', [], {
                BRAIN_API_BASE: base,
                SDK_STT_BASE_URL: base,
                SDK_CONVERSATIONS_DB_PATH: dbPath,
            });
            assert.equal(result.status, 0, result.stderr);
            const summary = JSON.parse(result.stdout.trim());
            assert.equal(summary.ok, true);
            assert.equal(summary.checks.brain.up, true);
            assert.equal(summary.checks.stt.up, true);
            assert.equal(summary.checks.db.exists, true);
            assert.ok(summary.checks.db.dirFreeBytes > 0);
        });
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('health-check: brain caido -> ok false y exit 1', async () => {
    const { dir, dbPath } = makeFixtureDb();
    try {
        // Puerto efimero cerrado: puerto 1 en loopback rechaza al instante.
        const result = await runScriptAsync('health-check.js', [], {
            BRAIN_API_BASE: 'http://127.0.0.1:1',
            SDK_STT_BASE_URL: 'http://127.0.0.1:1',
            SDK_CONVERSATIONS_DB_PATH: dbPath,
        });
        assert.equal(result.status, 1);
        const summary = JSON.parse(result.stdout.trim());
        assert.equal(summary.ok, false);
        assert.equal(summary.checks.brain.up, false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
