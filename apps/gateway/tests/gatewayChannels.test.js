const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const net = require('node:net');

async function unusedPort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
    });
}

test('SDK_GATEWAY_CHANNELS empty starts archive/control without connecting transports', { timeout: 20000 }, async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdkbot-gateway-channels-'));
    const children = [];
    t.after(async () => {
        for (const child of children) if (child.exitCode === null && child.signalCode === null) {
            const exited = once(child, 'exit');
            child.kill('SIGKILL');
            await exited;
        }
        await fs.rm(dir, { recursive: true, force: true });
    });
    const gateway = path.resolve(__dirname, '..');
    const preload = path.join(dir, 'offline.cjs');
    await fs.writeFile(preload, `
const Module=require('node:module');const path=require('node:path');const load=Module._load;
Module._load=function(request,parent,isMain){
  const value=load.apply(this,arguments);
  const resolved=Module._resolveFilename(request,parent);
  if(resolved===path.join(process.env.FIXTURE_GATEWAY,'services/resolvedResetJournal.js'))
    return {...value,createResolvedResetJournal:()=>value.createResolvedResetJournal({gatewayStateDir:process.env.FIXTURE_RESET_STORE})};
  if(resolved===path.join(process.env.FIXTURE_GATEWAY,'adapters/whatsappAdapter.js'))
    value.prototype.connect=async function(){throw Error('WhatsApp transport must not connect');};
  if(resolved===path.join(process.env.FIXTURE_GATEWAY,'adapters/telegramAdapter.js'))
    value.prototype.connect=async function(){throw Error('Telegram transport must not connect');};
  if(resolved===path.join(process.env.FIXTURE_GATEWAY,'services/internalBus.js')&&!value.fixtureWrapped){
    value.fixtureWrapped=true;
    const original=value.startInternalBus;
    value.startInternalBus=function(opts){
      const server=original(opts);
      server.once('listening',()=>process.send({port:server.address().port}));
      return server;
    };
  }
  return value;
};`);
    const contacts = path.join(dir, 'contacts.json');
    const settings = path.join(dir, 'settings.json');
    await fs.writeFile(contacts, '{}');
    await fs.writeFile(settings, '{}');
    const lock = path.join(dir, 'locks/gateway.lock');
    const store = path.join(dir, 'reset-store');
    await fs.mkdir(store);
    const statusPort = await unusedPort();
    const env = {
        ...process.env,
        NODE_ENV: 'development',
        NODE_OPTIONS: '--require=' + preload,
        FIXTURE_GATEWAY: gateway,
        FIXTURE_RESET_STORE: store,
        SDK_BOT_TEST: '1',
        SDK_TEST_LOG_PATH: path.join(dir, 'gateway.log'),
        SDK_RESET_JOURNAL_PATH: path.join(store, '.reset-journal.json'),
        SDK_GATEWAY_LOCK_PATH: lock,
        SDK_CONVERSATIONS_DB_PATH: path.join(dir, 'archive.db'),
        SDK_ATTACHMENT_DIR: path.join(dir, 'attachments'),
        SDK_AUTH_DIR: path.join(dir, 'auth'),
        SDK_CONTACTS_DB_PATH: contacts,
        SDK_SETTINGS_DB_PATH: settings,
        SDK_BROADCAST_DB_PATH: path.join(dir, 'broadcast.json'),
        SDK_MESSAGE_QUEUE_PATH: path.join(dir, 'queue.jsonl'),
        BRAIN_API_BASE: 'http://127.0.0.1:1',
        BRAIN_API_KEY: 'fixture-brain-key-no-network',
        STATUS_HOST: '127.0.0.1',
        STATUS_PORT: String(statusPort),
        INTERNAL_BUS_HOST: '127.0.0.1',
        INTERNAL_BUS_PORT: '0',
        SDK_PANEL_GATEWAY_SECRET: 'fixture-channels-secret-32bytes',
        SDK_GATEWAY_CHANNELS: ''
    };
    const child = spawn(process.execPath, [path.join(gateway, 'index.js')], {
        cwd: dir,
        env,
        stdio: ['ignore', 'ignore', 'pipe', 'ipc']
    });
    children.push(child);
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    await Promise.race([
        once(child, 'message'),
        once(child, 'exit').then(([code]) => { throw new Error(`Gateway exited early: ${code} ${stderr}`); })
    ]);
    assert.equal(await fs.readFile(lock, 'utf8'), String(child.pid));
    const ready = await fetch(`http://127.0.0.1:${statusPort}/health`);
    assert.equal(ready.status, 200, `${stderr}\n--- log ---\n${await fs.readFile(path.join(dir, 'gateway.log'), 'utf8').catch(() => '')}`);
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    assert.deepEqual(await exited, [0, null]);
    await assert.rejects(fs.stat(lock), { code: 'ENOENT' });
});