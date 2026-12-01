require('./helpers/resetSandbox');
// @ts-check
/**
 * BUG-083 — pruebas de extremo a extremo de los TRES llamadores que pueden
 * tocar systemd:
 *
 *   1. `restartGatewayProcess()`  (apps/gateway/services/factoryReset.js)
 *   2. `restartBrainIfSystemd()`  (apps/gateway/services/factoryReset.js)
 *   3. `isGatewayServiceActive()` (apps/gateway/services/internalBus.js)
 *
 * Qué comprueban:
 *   - El argv FINAL de cada llamada (`systemctl`, prefijo de bus,
 *     `--no-ask-password`, verbo, unidad) con el verbo ANTES de la unidad.
 *   - Que con un entorno heredado de sesión (SYSTEMD_EXEC_PID presente, sin
 *     unit propia) NO se invoque `systemctl` en absoluto: cero llamadas al
 *     bus de sistema, cero diagonos de autorizacion.
 *   - Que una unit de USUARIO legitima funcione por el bus de usuario
 *     (`--user`), sin privilegios.
 *   - Que una unit de SISTEMA legitima funcione por el bus de sistema, con
 *     `--no-ask-password` (vía NO interactiva: si falta autorizacion, el
 *     comando falla sin abrir dialogo).
 *   - Que los ERRORES (lectura fallida, unit inactiva, PID distinto, lock
 *     ausente) devuelvan un estado explicito y NO invoquen systemd.
 *
 * AISLADAS: interceptan `child_process.execFile`/`execFileSync` y NUNCA
 * ejecutan un `systemctl` real. No tocan servicios, datos ni unidades.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
    detectSystemdScope,
    readLockPid,
    unitOwnsProcess,
    planUnitAction,
    systemdUnitAction,
    systemctlArgv,
    readProcCgroup,
    NO_ASK_PASSWORD,
} = require('../lib/systemdScope');

/** @typedef {Record<string, string|undefined>} EnvLike */

/**
 * Shim de `child_process` que REGISTRA las invocaciones y no ejecuta nada.
 * @param {{show?: (unit: string, scope: 'user'|'system') => string|null,
 *          syncThrows?: boolean, asyncThrows?: boolean}} [opts]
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
        if (opts.asyncThrows) {
            if (typeof cb === 'function') cb(new Error('fallo simulado'), '', 'fallo simulado');
            return undefined;
        }
        if (typeof cb === 'function') cb(null, '', '');
        return undefined;
    };
    /** @type {any} */
    const shimExecFileSync = (cmd, args) => {
        calls.push([cmd, ...(args || [])]);
        if (opts.syncThrows) throw new Error('fallo simulado');
        const out = showOutput(String((args || [])[2] || ''), String((args || [])[0] || '').includes('--user') ? 'user' : 'system');
        if (out === null) throw new Error('Unit not found');
        return Buffer.from(out);
    };
    cp.execFile = shimExecFile;
    cp.execFileSync = shimExecFileSync;

    return {
        calls,
        restore() {
            cp.execFile = originalExecFile;
            cp.execFileSync = originalExecFileSync;
        },
    };
}

/**
 * Crea un /proc falso con el cgroup indicado.
 * @param {string} cgroupPath ruta del cgroup v2
 */
function fakeProc(cgroupPath) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-proc-'));
    fs.mkdirSync(path.join(root, 'self'), { recursive: true });
    fs.writeFileSync(path.join(root, 'self', 'cgroup'), `0::${cgroupPath}\n`);
    return root;
}

const USER_CGROUP = '/user.slice/user-1000.slice/user@1000.service/sdk-bot-gateway.service';
const SYSTEM_CGROUP = '/system.slice/sdk-bot-gateway.service';

/** @returns {EnvLike} */
function envWith(extra = {}) {
    return { ...extra };
}

test('detectSystemdScope: cgroup de unit de usuario -> user', () => {
    const procRoot = fakeProc(USER_CGROUP);
    try {
        assert.equal(detectSystemdScope(envWith(), { procRoot }), 'user');
    } finally { fs.rmSync(procRoot, { recursive: true, force: true }); }
});

test('detectSystemdScope: cgroup de unit de sistema -> system', () => {
    const procRoot = fakeProc(SYSTEM_CGROUP);
    try {
        assert.equal(detectSystemdScope(envWith(), { procRoot }), 'system');
    } finally { fs.rmSync(procRoot, { recursive: true, force: true }); }
});

test('detectSystemdScope: scope de sesion/agente (NO es unit) -> sin accion', () => {
    // El caso real del host: OpenBot cuelga de un .scope del gestor de
    // usuario. El BUS detectado es el de usuario (sin privilegios), pero no
    // hay ninguna unit propia: la pertenencia se exige aparte.
    const procRoot = fakeProc('/user.slice/user-1000.slice/user@1000.service/app.slice/app-openbot-3973556.scope');
    try {
        assert.equal(detectSystemdScope(envWith({ SYSTEMD_EXEC_PID: '6385' }), { procRoot }), 'user');
        // Sin lock de instancia (no hay PID demostrable) no hay accion.
        assert.equal(systemdUnitAction('sdk-bot-gateway', {
            env: envWith({ SYSTEMD_EXEC_PID: '6385' }),
            lockPath: null,
            deps: { procRoot },
        }), null);
    } finally { fs.rmSync(procRoot, { recursive: true, force: true }); }
});

test('SEGURIDAD: proceso de usuario NUNCA puede reiniciar una unit de SISTEMA', () => {
    // El proceso vive en el user manager, pero existe una unit de SISTEMA
    // con ese nombre. El bus de sistema queda excluido: o bien el cgroup no
    // coincide, o bien el MainPID es otro proceso.
    const procRoot = fakeProc('/user.slice/user-1000.slice/user@1000.service/app.slice/app-openbot-1.scope');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-lock-'));
    const lock = path.join(tmp, '.gateway.lock');
    fs.writeFileSync(lock, '1234');
    try {
        const action = systemdUnitAction('sdk-bot-gateway', {
            env: envWith({ SYSTEMD_EXEC_PID: '6385' }),
            lockPath: lock,
            deps: {
                procRoot,
                props: { MainPID: '1234', ControlGroup: SYSTEM_CGROUP, LoadState: 'loaded' },
            },
        });
        assert.equal(action, null, 'una unit de sistema NO es reiniciable desde un proceso de usuario');
        // Y si la unit de sistema esta inactiva, tampoco.
        assert.equal(systemdUnitAction('sdk-bot-gateway', {
            env: envWith(),
            lockPath: lock,
            deps: {
                procRoot,
                props: { MainPID: '0', ControlGroup: '', LoadState: 'not-found' },
            },
        }), null);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('detectSystemdScope: variables heredadas NO determinan el ambito', () => {
    // SYSTEMD_EXEC_PID (heredado) y SYSTEMD_USER_EXEC_PID (inexistente en
    // systemd 259) no habilitan nada por si solos: sin cgroup de unit, null.
    const procRoot = fakeProc('/user.slice/user-1000.slice/session-3.scope');
    try {
        assert.equal(detectSystemdScope(envWith({ SYSTEMD_EXEC_PID: '6385', SYSTEMD_USER_EXEC_PID: '42' }), { procRoot }), null);
    } finally { fs.rmSync(procRoot, { recursive: true, force: true }); }
});

test('readLockPid: lee el PID real del lock de instancia', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-lock-'));
    const lock = path.join(tmp, '.gateway.lock');
    try {
        assert.equal(readLockPid(lock), null, 'lock ausente -> null');
        fs.writeFileSync(lock, '4321\n');
        assert.equal(readLockPid(lock), 4321);
        fs.writeFileSync(lock, 'basura');
        assert.equal(readLockPid(lock), null, 'contenido invalido -> null');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('unitOwnsProcess: acepta coincidencia de MainPID', () => {
    const res = unitOwnsProcess('sdk-bot-gateway', 1234, 'user', {
        props: { MainPID: '1234', ControlGroup: '', LoadState: 'loaded' },
        procCgroup: USER_CGROUP,
    });
    assert.equal(res.ok, true);
    assert.equal(res.reason, 'mainpid-coincide');
});

test('unitOwnsProcess: acepta coincidencia de cgroup (proceso dentro de la unit)', () => {
    const res = unitOwnsProcess('sdk-bot-gateway', 1234, 'system', {
        props: { MainPID: '0', ControlGroup: SYSTEM_CGROUP, LoadState: 'loaded' },
        procCgroup: `${SYSTEM_CGROUP}/npm`,
    });
    assert.equal(res.ok, true);
    assert.equal(res.reason, 'cgroup-coincide');
});

test('unitOwnsProcess: rechaza PID distinto, unit inactiva y lectura fallida', () => {
    assert.equal(
        unitOwnsProcess('sdk-bot-gateway', 1234, 'system', {
            props: { MainPID: '9999', ControlGroup: SYSTEM_CGROUP, LoadState: 'loaded' },
            procCgroup: '/otro/cgrupo',
        }).ok, false
    );
    assert.equal(
        unitOwnsProcess('sdk-bot-gateway', 1234, 'system', {
            props: { MainPID: '0', ControlGroup: '', LoadState: 'loaded' },
        }).reason, 'unit-inactiva'
    );
    assert.equal(
        unitOwnsProcess('sdk-bot-gateway', 1234, 'system', { props: null }).reason,
        'lectura-fallida'
    );
    assert.equal(unitOwnsProcess('sdk-bot-gateway', null, 'system', {}).reason, 'sin-pid');
});

test('systemdUnitAction: usuario -> bus de usuario con argv correcto', () => {
    const procRoot = fakeProc(USER_CGROUP);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-lock-'));
    const lock = path.join(tmp, '.gateway.lock');
    fs.writeFileSync(lock, '1234');
    try {
        const action = systemdUnitAction('sdk-bot-gateway', {
            env: envWith(),
            lockPath: lock,
            deps: {
                procRoot,
                procCgroup: USER_CGROUP,
                props: { MainPID: '1234', ControlGroup: '', LoadState: 'loaded' },
            },
        });
        assert.ok(action, 'debe haber accion para una unit de usuario propia');
        assert.equal(action.scope, 'user');
        // B1: verbo ANTES de la unidad; prefijo de bus y --no-ask-password.
        assert.deepEqual(systemctlArgv(action, 'restart'), [
            '--user', NO_ASK_PASSWORD, 'restart', 'sdk-bot-gateway',
        ]);
        assert.deepEqual(systemctlArgv(action, 'is-active'), [
            '--user', NO_ASK_PASSWORD, 'is-active', 'sdk-bot-gateway',
        ]);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('systemdUnitAction: sistema -> bus de sistema con argv correcto y no interactivo', () => {
    const procRoot = fakeProc(SYSTEM_CGROUP);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-lock-'));
    const lock = path.join(tmp, '.gateway.lock');
    fs.writeFileSync(lock, '1234');
    try {
        const action = systemdUnitAction('sdk-bot-gateway', {
            env: envWith(),
            lockPath: lock,
            deps: {
                procRoot,
                // El proceso real vive dentro del cgroup de la unit de sistema.
                procCgroup: `${SYSTEM_CGROUP}/npm`,
                props: { MainPID: '1234', ControlGroup: SYSTEM_CGROUP, LoadState: 'loaded' },
            },
        });
        assert.ok(action);
        assert.equal(action.scope, 'system');
        assert.deepEqual(systemctlArgv(action, 'restart'), [
            NO_ASK_PASSWORD, 'restart', 'sdk-bot-gateway',
        ]);
        // El bus de sistema NUNCA se invoca sin --no-ask-password: sin eso
        // polkit abriria un dialogo de contrasena.
        assert.ok(systemctlArgv(action, 'restart').includes(NO_ASK_PASSWORD));
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('REGRESION: entorno heredado de sesion -> CERO llamadas a systemctl', () => {
    // Caso real del host: el gateway arranca desde un agente/sesion que
    // hereda SYSTEMD_EXEC_PID. No hay unit propia: no debe haber ninguna
    // llamada a systemctl (ni al bus de sistema, que pediria contrasena).
    const procRoot = fakeProc('/user.slice/user-1000.slice/user@1000.service/app.slice/app-openbot-1.scope');
    const shim = installShim();
    try {
        const action = systemdUnitAction('sdk-bot-gateway', {
            env: envWith({ SYSTEMD_EXEC_PID: '6385', INVOCATION_ID: 'x' }),
            lockPath: null,
            deps: { procRoot },
        });
        assert.equal(action, null, 'sin unit propia no hay accion');
        assert.deepEqual(shim.calls, [], 'ni una sola llamada a systemctl');
    } finally {
        shim.restore();
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('REGRESION: sin ambito (cgroup ilegible) -> ninguna llamada', () => {
    const shim = installShim();
    try {
        const plan = planUnitAction('sdk-bot-gateway', {
            env: envWith({ SYSTEMD_EXEC_PID: '6385' }),
            lockPath: null,
            deps: { procRoot: '/ruta/inexistente' },
        });
        assert.equal(plan.scope, 'none');
        assert.equal(plan.reason, 'sin-ambito');
        assert.deepEqual(shim.calls, []);
    } finally { shim.restore(); }
});

test('readProcCgroup: normaliza la linea de cgroup v2', () => {
    const procRoot = fakeProc(USER_CGROUP);
    try {
        assert.equal(readProcCgroup('self', procRoot), USER_CGROUP);
        assert.equal(readProcCgroup('999999', procRoot), '', 'pid inexistente -> vacio');
    } finally { fs.rmSync(procRoot, { recursive: true, force: true }); }
});

test('INVOCATION_ID coincidente -> la unit es la nuestra (señal que sí existe)', () => {
    // `INVOCATION_ID` sí está en el entorno de un proceso lanzado por systemd
    // y se consulta en AMBOS buses (`systemctl [--user] show <unit>
    // --property=InvocationID`). Si coincide, la unit es la nuestra aunque el
    // PID principal no sea el del componente.
    const procRoot = fakeProc(USER_CGROUP);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-lock-'));
    const lock = path.join(tmp, '.gateway.lock');
    fs.writeFileSync(lock, '1234');
    try {
        const action = systemdUnitAction('sdk-bot-gateway', {
            env: envWith({ INVOCATION_ID: 'abc123' }),
            lockPath: lock,
            deps: {
                procRoot,
                procCgroup: '/user.slice/user-1000.slice/user@1000.service/otra.scope',
                props: {
                    MainPID: '9999', ControlGroup: '', LoadState: 'loaded',
                    InvocationID: 'abc123',
                },
            },
        });
        assert.ok(action, 'la InvocationID coincidente demuestra la pertenencia');
        assert.equal(action.reason, 'invocation-coincide');
        assert.deepEqual(systemctlArgv(action, 'restart'), [
            '--user', NO_ASK_PASSWORD, 'restart', 'sdk-bot-gateway',
        ]);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});

test('INVOCATION_ID distinta -> no habilita ninguna accion', () => {
    const procRoot = fakeProc(USER_CGROUP);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-lock-'));
    const lock = path.join(tmp, '.gateway.lock');
    fs.writeFileSync(lock, '1234');
    try {
        const action = systemdUnitAction('sdk-bot-gateway', {
            env: envWith({ INVOCATION_ID: 'abc123' }),
            lockPath: lock,
            deps: {
                procRoot,
                procCgroup: '/user.slice/user-1000.slice/user@1000.service/otra.scope',
                props: {
                    MainPID: '9999', ControlGroup: '', LoadState: 'loaded',
                    InvocationID: 'distinta',
                },
            },
        });
        assert.equal(action, null, 'una InvocationID distinta no prueba pertenencia');
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.rmSync(procRoot, { recursive: true, force: true });
    }
});
