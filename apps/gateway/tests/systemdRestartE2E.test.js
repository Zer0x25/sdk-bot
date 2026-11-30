require('./helpers/resetSandbox');
// @ts-check
/**
 * BUG-083 — pruebas de EXTREMO A EXTINO de los TRES llamadores que pueden
 * tocar systemd. A diferencia de `systemdScope.test.js` (que prueba el
 * helper), aquí se ejercitan los CALLERS reales y se afirma el argv final
 * que sale hacia `systemctl`:
 *
 *   1. `restartGatewayProcess()`  (apps/gateway/services/factoryReset.js)
 *   2. `restartBrainIfSystemd()`  (apps/gateway/services/factoryReset.js)
 *   3. `isGatewayServiceActive()` (apps/gateway/services/internalBus.js)
 *
 * Casos cubiertos:
 *   - Entorno heredado de sesión (caso real del host): CERO llamadas.
 *   - Unit de USUARIO propia: bus `--user`, argv correcto, sin privilegios.
 *   - Unit de SISTEMA propia: bus de sistema, argv correcto, con
 *     `--no-ask-password` (vía NO interactiva: si falta autorización, el
 *     comando falla sin abrir diálogo).
 *   - ERRORES: lectura de properties fallida, unit inexistente, PID
 *     distinto, lock ausente → estado explícito y NINGUNA llamada.
 *
 * AISLADAS: interceptan `child_process.execFile`/`execFileSync`; nunca
 * ejecutan un `systemctl` real, no tocan servicios, datos ni unidades.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// --- Rutas de estado a temporales ANTES de require (regla de AGENTS.md) ---
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-e2e-sysd-'));
process.env.SDK_CONVERSATIONS_DB_PATH = path.join(tmp, 'conversations.db');
process.env.SDK_ATTACHMENT_DIR = path.join(tmp, 'attachments');
process.env.SDK_AUTH_DIR = path.join(tmp, 'auth_info_baileys');
process.env.SDK_CONTACTS_DB_PATH = path.join(tmp, 'contacts_db.json');
process.env.SDK_SETTINGS_DB_PATH = path.join(tmp, 'settings_db.json');
process.env.SDK_BROADCAST_DB_PATH = path.join(tmp, 'broadcast_db.json');
process.env.SDK_MESSAGE_QUEUE_PATH = path.join(tmp, 'queue', 'pending_messages.jsonl');
process.env.BRAIN_MEMORY_DB = path.join(tmp, 'memory.db');
process.env.BRAIN_PROVIDERS_CONFIG_PATH = path.join(tmp, 'ai_providers.json');
process.env.SDK_ADMIN_WEB_LOG_GATEWAY = path.join(tmp, 'gwlogs');
process.env.SDK_ADMIN_WEB_LOG_BRAIN = path.join(tmp, 'brlogs');
process.env.SDK_GATEWAY_LOCK_PATH = path.join(tmp, '.gateway.lock');
process.env.SDK_BRAIN_LOCK_PATH = path.join(tmp, '.brain.lock');
// El runner NO debe morir por el restart del gateway.
process.env.SDK_RESET_NO_EXIT = '1';

const { restartGatewayProcess, restartBrainIfSystemd, lockFiles } = require('../services/factoryReset');
const { NO_ASK_PASSWORD } = require('../lib/systemdScope');

const USER_CGROUP = '/user.slice/user-1000.slice/user@1000.service/sdk-bot-gateway.service';
const SYSTEM_CGROUP = '/system.slice/sdk-bot-gateway.service';
const SESSION_CGROUP = '/user.slice/user-1000.slice/user@1000.service/app.slice/app-openbot-1.scope';

test.after(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    for (const k of [
        'SDK_CONVERSATIONS_DB_PATH', 'SDK_ATTACHMENT_DIR', 'SDK_AUTH_DIR', 'SDK_CONTACTS_DB_PATH',
        'SDK_SETTINGS_DB_PATH', 'SDK_BROADCAST_DB_PATH', 'SDK_MESSAGE_QUEUE_PATH', 'BRAIN_MEMORY_DB',
        'BRAIN_PROVIDERS_CONFIG_PATH', 'SDK_ADMIN_WEB_LOG_GATEWAY', 'SDK_ADMIN_WEB_LOG_BRAIN',
        'SDK_GATEWAY_LOCK_PATH', 'SDK_BRAIN_LOCK_PATH', 'SDK_RESET_NO_EXIT',
    ]) delete process.env[k];
});

/**
 * Shim de `child_process` que REGISTRA invocaciones y no ejecuta nada.
 * @param {{show?: (unit: string, scope: 'user'|'system') => string|null,
 *          syncThrows?: boolean}} [opts]
 */
function installShim(opts = {}) {
    const cp = require('node:child_process');
    const originalExecFile = cp.execFile;
    const originalExecFileSync = cp.execFileSync;
    /** @type {string[][]} */
    const calls = [];
    const showOutput = opts.show || (() => null);

    /** @type {any} */
    const shimExecFile = (cmd, args, cb) => {
        calls.push([cmd, ...(args || [])]);
        if (typeof cb === 'function') cb(null, '', '');
        return undefined;
    };
    /** @type {any} */
    const shimExecFileSync = (cmd, args) => {
        calls.push([cmd, ...(args || [])]);
        if (opts.syncThrows) throw new Error('fallo simulado');
        const argv = args || [];
        const unit = String(argv[2] || '');
        const scope = argv.includes('--user') ? 'user' : 'system';
        const out = showOutput(unit, scope);
        if (out === null) throw new Error('Unit not found');
        return Buffer.from(out);
    };
    cp.execFile = shimExecFile;
    cp.execFileSync = shimExecFileSync;

    return {
        calls,
        /** @returns {string[][]} solo las llamadas a systemctl */
        systemctlCalls() { return calls.filter(c => c[0] === 'systemctl'); },
        restore() {
            cp.execFile = originalExecFile;
            cp.execFileSync = originalExecFileSync;
        },
    };
}

/**
 * Crea un /proc falso con el cgroup indicado.
 * @param {string} cgroupPath
 */
function fakeProc(cgroupPath) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-e2e-proc-'));
    fs.mkdirSync(path.join(root, 'self'), { recursive: true });
    fs.writeFileSync(path.join(root, 'self', 'cgroup'), `0::${cgroupPath}\n`);
    return root;
}

/** Escribe un lock de instancia con el PID dado. @param {string} file @param {number} pid */
function writeLock(file, pid) {
    fs.writeFileSync(file, String(pid));
}

/**
 * Resuelve el helper con un cgroup y properties inyectados (equivalente a
 * tener una unit real), sin tocar el sistema.
 * @param {{procRoot: string, procCgroup: string, props: Record<string,string>|null}} deps
 */
/** @param {any} deps */
function resolverWith(deps) {
    const scope = require('../lib/systemdScope');
    return (unit, opts) => scope.systemdUnitAction(unit, { ...opts, deps });
}

// ---------------------------------------------------------------------------
// 1) restartGatewayProcess
// ---------------------------------------------------------------------------

test('E2E 1: restartGatewayProcess con unit de USUARIO propia -> argv del bus de usuario', async () => {
    const procRoot = fakeProc(USER_CGROUP);
    writeLock(lockFiles().gateway, 4242);
    const shim = installShim();
    // Esta prueba EJERCIITA la ruta real del restart: se quita el flag de
    // test y se inyecta un `exit` inocuo para que el runner no muera.
    delete process.env.SDK_RESET_NO_EXIT;
    try {
        restartGatewayProcess({
            resolveAction: resolverWith({
                procRoot,
                procCgroup: USER_CGROUP,
                props: { MainPID: '4242', ControlGroup: '', LoadState: 'loaded' },
            }),
            // `exec` explicito: el modulo capturo `execFile` al importarse,
            // asi que el shim global no lo alcanzaria.
            exec: /** @type {any} */ ((cmd, args, cb) => {
                shim.calls.push([cmd, ...(args || [])]);
                if (typeof cb === 'function') cb(null, '', '');
            }),
            exit: () => {},
        });
        await new Promise(r => setTimeout(r, 700));
        const calls = shim.systemctlCalls();
        assert.equal(calls.length, 1, 'debe haber exactamente una llamada a systemctl');
        // B1: verbo ANTES de la unidad. B2/B7: bus de usuario correcto.
        assert.deepEqual(calls[0], [
            'systemctl', '--user', NO_ASK_PASSWORD, 'restart', 'sdk-bot-gateway',
        ]);
    } finally {
        process.env.SDK_RESET_NO_EXIT = '1';
        shim.restore();
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('E2E 1: restartGatewayProcess con entorno heredado -> CERO llamadas a systemctl', async () => {
    const procRoot = fakeProc(SESSION_CGROUP);
    const shim = installShim();
    try {
        restartGatewayProcess({
            resolveAction: resolverWith({ procRoot, procCgroup: SESSION_CGROUP, props: null }),
            exec: /** @type {any} */ ((cmd, args, cb) => {
                shim.calls.push([cmd, ...(args || [])]);
                if (typeof cb === 'function') cb(null, '', '');
            }),
            exit: () => {},
        });
        await new Promise(r => setTimeout(r, 700));
        assert.deepEqual(shim.systemctlCalls(), [], 'ninguna llamada: no hay unit propia');
    } finally {
        shim.restore();
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// 2) restartBrainIfSystemd
// ---------------------------------------------------------------------------

test('E2E 2: restartBrainIfSystemd con unit de SISTEMA propia -> bus de sistema no interactivo', () => {
    const procRoot = fakeProc(SYSTEM_CGROUP);
    writeLock(lockFiles().brain, 5151);
    const shim = installShim();
    try {
        const result = restartBrainIfSystemd({
            resolveAction: resolverWith({
                procRoot,
                procCgroup: '/system.slice/sdk-bot-brain.service/npm',
                props: { MainPID: '5151', ControlGroup: '/system.slice/sdk-bot-brain.service', LoadState: 'loaded' },
            }),
            exec: /** @type {any} */ ((cmd, args, cb) => {
                shim.calls.push([cmd, ...(args || [])]);
                if (typeof cb === 'function') cb(null, '', '');
            }),
        });
        const calls = shim.systemctlCalls();
        assert.equal(calls.length, 1);
        assert.deepEqual(calls[0], [
            'systemctl', NO_ASK_PASSWORD, 'restart', 'sdk-bot-brain',
        ]);
        // El bus de sistema NUNCA sin --no-ask-password (evita el diálogo).
        assert.ok(calls[0].includes(NO_ASK_PASSWORD));
        assert.equal(result, true);
    } finally {
        shim.restore();
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('E2E 2: restartBrainIfSystemd sin unit propia -> estado explicito y CERO llamadas', () => {
    const procRoot = fakeProc(SESSION_CGROUP);
    const shim = installShim();
    try {
        const result = restartBrainIfSystemd({
            resolveAction: resolverWith({ procRoot, procCgroup: SESSION_CGROUP, props: null }),
        });
        assert.deepEqual(shim.systemctlCalls(), []);
        assert.equal(result, false);
        // El resultado NO afirma que la memoria quedó limpia: eso lo
        // garantiza la purga por API del brain, no este booleano.
        assert.equal(Object.prototype.hasOwnProperty.call(result, 'memoryCleared'), false);
    } finally {
        shim.restore();
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// 3) isGatewayServiceActive
// ---------------------------------------------------------------------------

test('E2E 3: isGatewayServiceActive con unit de USUARIO -> consulta el bus de usuario', () => {
    const procRoot = fakeProc(USER_CGROUP);
    writeLock(lockFiles().gateway, 4242);
    const shim = installShim({ show: () => 'active\n' });
    try {
        const bus = require('../services/internalBus');
        const result = bus.isGatewayServiceActiveForTests({
            resolveAction: resolverWith({
                procRoot,
                procCgroup: USER_CGROUP,
                props: { MainPID: '4242', ControlGroup: '', LoadState: 'loaded' },
            }),
        });
        assert.equal(result, true);
        const calls = shim.systemctlCalls();
        assert.equal(calls.length, 1);
        assert.deepEqual(calls[0], [
            'systemctl', '--user', NO_ASK_PASSWORD, 'is-active', 'sdk-bot-gateway',
        ]);
    } finally {
        shim.restore();
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('E2E 3: isGatewayServiceActive con entorno heredado -> CERO llamadas y estado activo', () => {
    const procRoot = fakeProc(SESSION_CGROUP);
    const shim = installShim();
    try {
        const bus = require('../services/internalBus');
        const result = bus.isGatewayServiceActiveForTests({
            resolveAction: resolverWith({ procRoot, procCgroup: SESSION_CGROUP, props: null }),
        });
        assert.deepEqual(shim.systemctlCalls(), [], 'ninguna llamada sin unit propia');
        assert.equal(result, true, 'estado conservador: se considera activo');
    } finally {
        shim.restore();
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Errores
// ---------------------------------------------------------------------------

test('E2E: error de lectura de properties -> CERO llamadas y estado explicito', () => {
    const procRoot = fakeProc(SYSTEM_CGROUP);
    writeLock(lockFiles().brain, 5151);
    const shim = installShim({ syncThrows: true });
    try {
        const result = restartBrainIfSystemd({
            resolveAction: resolverWith({ procRoot, procCgroup: '', props: null }),
        });
        assert.equal(result, false);
        assert.deepEqual(shim.systemctlCalls(), [], 'un fallo de lectura NO debe intentar reiniciar');
    } finally {
        shim.restore();
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('E2E: lock ausente (sin PID demostrable) -> CERO llamadas', () => {
    const procRoot = fakeProc(SYSTEM_CGROUP);
    const shim = installShim();
    try {
        fs.rmSync(lockFiles().brain, { force: true });
        const result = restartBrainIfSystemd({
            resolveAction: resolverWith({
                procRoot,
                procCgroup: '/system.slice/sdk-bot-brain.service/npm',
                props: { MainPID: '5151', ControlGroup: '/system.slice/sdk-bot-brain.service', LoadState: 'loaded' },
            }),
        });
        assert.equal(result, false);
        assert.deepEqual(shim.systemctlCalls(), []);
    } finally {
        shim.restore();
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('E2E: unit inexistente (LoadState=not-found) -> CERO llamadas', () => {
    const procRoot = fakeProc(SYSTEM_CGROUP);
    writeLock(lockFiles().brain, 5151);
    const shim = installShim();
    try {
        const result = restartBrainIfSystemd({
            resolveAction: resolverWith({
                procRoot,
                procCgroup: '/system.slice/sdk-bot-brain.service/npm',
                props: { MainPID: '0', ControlGroup: '', LoadState: 'not-found' },
            }),
        });
        assert.equal(result, false);
        assert.deepEqual(shim.systemctlCalls(), []);
    } finally {
        shim.restore();
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('E2E SEGURIDAD: proceso de USUARIO no reinicia una unit de SISTEMA', () => {
    const procRoot = fakeProc(SESSION_CGROUP);
    writeLock(lockFiles().brain, 5151);
    const shim = installShim();
    try {
        const result = restartBrainIfSystemd({
            resolveAction: resolverWith({
                procRoot,
                procCgroup: SESSION_CGROUP,
                props: { MainPID: '5151', ControlGroup: '/system.slice/sdk-bot-brain.service', LoadState: 'loaded' },
            }),
        });
        assert.equal(result, false, 'una unit de sistema NO es reiniciable desde un proceso de usuario');
        assert.deepEqual(shim.systemctlCalls(), []);
    } finally {
        shim.restore();
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('los tres llamadores consultan show simulado y generan argv no interactivo', async () => {
    const procRoot = fakeProc(USER_CGROUP);
    const shim = installShim();
    writeLock(lockFiles().gateway, 4242); writeLock(lockFiles().brain, 4242);
    const shows = [];
    const resolver = resolverWith({ procRoot, procCgroup: USER_CGROUP, execFileSync: (cmd, args) => {
        shows.push([cmd, ...args]); return Buffer.from(`LoadState=loaded\nMainPID=4242\nControlGroup=${USER_CGROUP}\n`);
    } });
    const calls = [];
    delete process.env.SDK_RESET_NO_EXIT;
    try {
        restartGatewayProcess({ resolveAction: resolver, exec: (cmd, args, cb) => { calls.push([cmd, ...args]); cb(null, '', ''); }, exit: () => {} });
        assert.equal(restartBrainIfSystemd({ resolveAction: resolver, exec: (cmd, args, cb) => { calls.push([cmd, ...args]); cb(null, '', ''); } }), true);
        const { isGatewayServiceActiveForTests } = require('../services/internalBus');
        assert.equal(isGatewayServiceActiveForTests({ resolveAction: resolver, execFileSync: (cmd, args) => { calls.push([cmd, ...args]); return Buffer.from('active'); } }), true);
        await new Promise(resolve => setTimeout(resolve, 700));
        assert.equal(shows.length, 3);
        for (const call of shows) assert.deepEqual(call.slice(0, 4), ['systemctl', '--user', '--no-ask-password', 'show']);
        assert.deepEqual(calls.map(call => call.slice(0, 4)), [
            ['systemctl', '--user', '--no-ask-password', 'restart'],
            ['systemctl', '--user', '--no-ask-password', 'is-active'],
            ['systemctl', '--user', '--no-ask-password', 'restart']
        ]);
    } finally { process.env.SDK_RESET_NO_EXIT = '1'; shim.restore(); fs.rmSync(procRoot, { recursive: true, force: true }); }
});

test('sin unidad demostrada el fallback sale sin intentar systemctl', async () => {
    let exited = 0; let invoked = 0;
    delete process.env.SDK_RESET_NO_EXIT;
    try {
        restartGatewayProcess({ resolveAction: () => null, exec: () => { invoked++; }, exit: () => { exited++; } });
        await new Promise(resolve => setTimeout(resolve, 700));
        assert.equal(invoked, 0); assert.equal(exited, 1);
    } finally { process.env.SDK_RESET_NO_EXIT = '1'; }
});
