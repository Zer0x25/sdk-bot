'use strict';

/**
 * Deteccion del ambito de systemd que REALMENTE supervisa un proceso.
 *
 * Contexto (BUG-083): el gateway pedia la contrasena del usuario al
 * arrancar/reiniciar. La causa no era `sudo` en el repo: era que el gateway
 * tomaba la presencia heredada de `SYSTEMD_EXEC_PID` como prueba de que lo
 * supervisaba una unit de systemd, y ejecutaba `systemctl restart <unidad>`
 * en el bus del SISTEMA (sin `--user`). Esa llamada exige autorizacion
 * polkit (`org.freedesktop.systemd1.manage-units`) y por eso aparecia un
 * dialogo de contrasena por llamada.
 *
 * `SYSTEMD_EXEC_PID` NO sirve como prueba: systemd lo exporta a TODO proceso
 * que lanza, incluidos los hijos del gestor de usuario (`systemd --user`) y
 * cualquier agente o IDE que cuelgue de el. Solo indica "alguien me lanzo
 * desde systemd", no "existe mi unidad de sistema".
 *
 * Reglas que aplica este modulo:
 *
 *  1. La pertenencia a una unidad se DEMUESTRA con la PID real del proceso
 *     (la que escribe el lock de instancia del componente): se comprueba que
 *     ese proceso vive dentro del cgroup de la unit (`ControlGroup`) o que es
 *     su `MainPID`. Ninguna variable heredada de la sesion decide nada.
 *  2. El bus se elige por el ambito demostrado (cgroup del proceso), no por
 *     una variable de entorno: usuario -> `systemctl --user`, sistema ->
 *     `systemctl`.
 *  3. Toda invocacion lleva `--no-ask-password`: si falta autorizacion, el
 *     comando falla de inmediato y sin abrir NINGUN dialogo. El error se
 *     comunica; no se reintenta ni se pide contrasena.
 *  4. Si no se puede demostrar la pertenencia, NO se invoca `systemctl`
 *     (ni para leer ni para reiniciar) y se devuelve un estado explicito.
 *
 * Nota de semantica: `systemctl is-active` es una LECTURA (GetUnit) y no
 * abre dialogo polkit; `systemctl restart` (start/stop) si lo abriria en el
 * bus del sistema. Por eso toda operacion, de lectura o de escritura, lleva
 * `--no-ask-password`: si polkit lo pidiera, el comando falla sin dialogo.
 */

const fs = require('node:fs');
const { execFile, execFileSync } = require('node:child_process');

/**
 * Unit del gateway. Los nombres historicos (`sdk-bot-gateway`) siguen siendo
 * los del repo; `SDK_GATEWAY_SERVICE` permite sobreescribirlos.
 * @param {NodeJS.ProcessEnv} [env]
 */
function gatewayUnit(env = process.env) {
    return env.SDK_GATEWAY_SERVICE || 'sdk-bot-gateway';
}

/**
 * Unit del brain.
 * @param {NodeJS.ProcessEnv} [env]
 */
function brainUnit(env = process.env) {
    return env.SDK_BRAIN_SERVICE || 'sdk-bot-brain';
}

/**
 * Marca que se antepone a CUALQUIER llamada a `systemctl` para que una
 * accion privilegiada falle de forma inmediata y no interactiva si falta
 * autorizacion polkit. Sin esto, `systemctl restart` en el bus del sistema
 * abre un dialogo de contrasena.
 */
const NO_ASK_PASSWORD = '--no-ask-password';

/**
 * Prefijo de argv por ambito. El verbo va DESPUES del prefijo y antes de
 * la unidad: `systemctl --user --no-ask-password restart <unit>`.
 * @param {'user'|'system'} scope
 */
function scopePrefix(scope) {
    return scope === 'user' ? ['--user'] : [];
}

/**
 * Normaliza una linea de cgroup v2/v1 a su ruta (`/user.slice/...`).
 * @param {string} raw
 */
function normalizeCgroup(raw) {
    const line = String(raw || '').split('\n').map(l => l.trim()).find(l => l.includes(':'));
    if (!line) return '';
    const parts = line.split(':');
    const path = parts.slice(2).join(':');
    return path.startsWith('/') ? path : '';
}

/**
 * Lee el cgroup de un proceso. `pid` puede ser `self`.
 * @param {number|string} pid
 * @param {string} [procRoot]
 */
function readProcCgroup(pid = 'self', procRoot = '/proc') {
    try {
        return normalizeCgroup(fs.readFileSync(`${procRoot}/${pid}/cgroup`, 'utf8'));
    } catch {
        return '';
    }
}

/**
 * Ambito de systemd que parece supervisar este proceso, segun las señales
 * ESTRUCTURALES del proceso (no variables heredadas de un launcher).
 *
 * La senal fiable es el cgroup: un proceso de una unit de usuario vive bajo
 * `user@<uid>.service`; uno de una unit de sistema, bajo `/system.slice/...`.
 * Un proceso lanzado desde una sesion de escritorio o un agente cuelga de un
 * `.scope` (p. ej. `app-openbot-....scope`), que NO es una unit de servicio:
 * ahi no hay nada que reiniciar con `systemctl`.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{procPath?: string, procRoot?: string}} [opts]
 * @returns {'system'|'user'|null}
 */
function detectSystemdScope(env = process.env, opts = {}) {
    const procRoot = opts.procRoot || '/proc';
    const procPath = opts.procPath || `${procRoot}/self/cgroup`;
    let cgroup = '';
    try {
        cgroup = normalizeCgroup(fs.readFileSync(procPath, 'utf8'));
    } catch {
        // Sin cgroup legible no se puede decidir el bus: no se actua. Es
        // preferible no reiniciar a reiniciar en el bus equivocado.
    }    // `user@<uid>.service` = ambito de usuario. En cgroup v2 la linea suele
    // ser `0::/user.slice/user-1000.slice/user@1000.service/...`.
    if (/user@\d+\.service/.test(cgroup)) return 'user';
    // `/system.slice/` = ambito de sistema.
    if (/\/system\.slice\//.test(cgroup)) return 'system';
    // Sin cgroup legible no se puede decidir el bus: no se actua. Es
    // preferible no reiniciar a reiniciar en el bus equivocado.
    void env;
    return null;
}

/**
 * PID real de un componente, leido de su lock de instancia. El gateway y el
 * brain escriben su PID en un lock (`SDK_GATEWAY_LOCK_PATH` /
 * `SDK_BRAIN_LOCK_PATH`); ese PID es el ancla para demostrar que la unit
 * cuya `MainPID`/`ControlGroup` coincide es NUESTRA unidad.
 *
 * @param {string} lockPath
 * @returns {number|null}
 */
function readLockPid(lockPath) {
    if (!lockPath) return null;
    try {
        const raw = fs.readFileSync(lockPath, 'utf8').trim();
        const pid = Number.parseInt(raw, 10);
        return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
        return null;
    }
}

/**
 * Properties de una unit, leidas del bus que corresponde a su ambito.
 *
 * `show` es una lectura (GetUnitProperties): no abre dialogo polkit. Aun
 * asi lleva `--no-ask-password` para que, si algun dia se usa con un verbo
 * privilegiado, el fallo sea inmediato y no interactivo.
 *
 * @param {string} unit
 * @param {'user'|'system'} scope
 * @param {{execFileSync?: typeof execFileSync}} [deps]
 * @returns {Record<string, string>|null} null si no se pudo leer.
 */
function readUnitProperties(unit, scope, deps = {}) {
    const run = deps.execFileSync || execFileSync;
    try {
        const out = run(
            'systemctl',
            [...scopePrefix(scope), NO_ASK_PASSWORD, 'show', unit,
                '--property=MainPID,InvocationID,ActiveState,SubState,LoadState,FragmentPath,ControlGroup'],
            { stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }
        ).toString().trim();
        /** @type {Record<string, string>} */
        const props = {};
        for (const line of out.split('\n')) {
            const idx = line.indexOf('=');
            if (idx <= 0) continue;
            props[line.slice(0, idx)] = line.slice(idx + 1);
        }
        return props;
    } catch {
        return null;
    }
}

/**
 * Ambito que se deduce de un cgroup: 'user' si esta bajo `user@<uid>.service`,
 * 'system' si esta bajo `/system.slice/`.
 * @param {string} cgroup
 * @returns {'user'|'system'|null}
 */
function controlGroupScope(cgroup) {
    const path = String(cgroup || '');
    if (!path) return null;
    if (/user@\d+\.service/.test(path)) return 'user';
    if (/\/system\.slice\//.test(path)) return 'system';
    return null;
}

/**
 * ¿La unit indicada supervise NUESTRO proceso?
 *
 * Se exige que el proceso real del componente (PID del lock de instancia) viva
 * dentro del cgroup de la unit (`ControlGroup`), o que sea su `MainPID`. Esa
 * coincidencia es la prueba: demuestra que la unit existe, que pertenece a
 * este ambito y que es la nuestra.
 *
 * @param {string} unit
 * @param {number|null} pid PID real del componente (del lock de instancia)
 * @param {'user'|'system'} scope
 * @param {{execFileSync?: typeof execFileSync, props?: Record<string,string>|null,
 *          procRoot?: string, procCgroup?: string,
 *          invocationId?: string}} [deps]
 * @returns {{ok: boolean, reason: string, mainPid?: string, controlGroup?: string}}
 */
function unitOwnsProcess(unit, pid, scope, deps = {}) {
    if (!unit) return { ok: false, reason: 'sin-unit' };
    if (!pid) return { ok: false, reason: 'sin-pid' };
    const props = deps.props !== undefined
        ? deps.props
        : readUnitProperties(unit, scope, deps);
    if (!props) return { ok: false, reason: 'lectura-fallida' };
    const loadState = String(props.LoadState || '').trim();
    if (loadState && loadState !== 'loaded') return { ok: false, reason: `unit-${loadState}` };

    const mainPid = String(props.MainPID || '').trim();
    const controlGroup = String(props.ControlGroup || '').trim();

    // Prueba 0: la `InvocationID` del proceso coincide con la de la unit.
    // `INVOCATION_ID` si existe en el entorno de un proceso lanzado por
    // systemd y se puede consultar en AMBOS buses (`systemctl [--user] show
    // <unit> --property=InvocationID`). Si coincide, la unit es la nuestra
    // aunque el PID principal no sea el del componente. La senal se lee del
    // bus que corresponde al ambito, asi que no cruza ambitos.
    const procInvocationId = String(deps.invocationId || '').trim();
    const unitInvocationId = String(props.InvocationID || '').trim();
    if (procInvocationId && unitInvocationId && procInvocationId === unitInvocationId) {
        return { ok: true, reason: 'invocation-coincide', mainPid, controlGroup };
    }

    // Prueba 1 (preferida): el proceso vive dentro del cgroup de la unit.
    // Cubre los casos reales donde el PID principal de systemd no es el
    // proceso del componente (por ejemplo `npm start` o un worker).
    if (controlGroup) {
        const procCgroup = deps.procCgroup !== undefined
            ? deps.procCgroup
            : readProcCgroup(pid, deps.procRoot || '/proc');
        if (procCgroup && (procCgroup === controlGroup || procCgroup.startsWith(`${controlGroup}/`))) {
            return { ok: true, reason: 'cgroup-coincide', mainPid, controlGroup };
        }
        // El cgroup del proceso NO es el de la unit: pertenece a otra unit
        // (o a ninguna). No se puede afirmar que esta unit sea nuestra.
        return { ok: false, reason: 'cgroup-distinto', mainPid, controlGroup };
    }
    // Prueba 2: el proceso ES el MainPID de la unit. Solo vale si ademas el
    // cgroup del proceso esta dentro del MISMO ambito que la unit: de otro
    // modo un proceso de usuario podria reiniciar una unit de sistema.
    if (mainPid && mainPid !== '0' && mainPid === String(pid)) {
        const procCgroup = deps.procCgroup !== undefined
            ? deps.procCgroup
            : readProcCgroup(pid, deps.procRoot || '/proc');
        const unitScope = controlGroupScope(controlGroup) || scope;
        const procScope = controlGroupScope(procCgroup);
        if (!procScope || procScope !== unitScope) {
            return { ok: false, reason: 'ambito-distinto', mainPid, controlGroup };
        }
        return { ok: true, reason: 'mainpid-coincide', mainPid, controlGroup };
    }
    if (!controlGroup && (!mainPid || mainPid === '0')) return { ok: false, reason: 'unit-inactiva' };
    return { ok: false, reason: 'pid-distinto', mainPid, controlGroup };
}

/**
 * Decision sobre una unit: que ambito usar, con que bus, y si se puede
 * actuar. No ejecuta nada: solo describe la accion.
 *
 * @param {string} unit
 * @param {object} opts
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {string|null} [opts.lockPath] lock de instancia del componente
 * @param {{execFileSync?: typeof execFileSync, procRoot?: string, procPath?: string,
 *          procCgroup?: string, props?: Record<string,string>|null,
 *          invocationId?: string}} [opts.deps]
 * @returns {{scope: 'user'|'system'|'none', args: string[], unit: string,
 *            pid: number|null, reason: string}}
 */
function planUnitAction(unit, { env = process.env, lockPath = null, deps = {} } = {}) {
    const scope = detectSystemdScope(env, deps);
    if (!scope) {
        return { scope: 'none', args: [], unit, pid: null, reason: 'sin-ambito' };
    }
    const pid = readLockPid(lockPath);
    const owns = unitOwnsProcess(unit, pid, scope, {
        invocationId: String(env.INVOCATION_ID || '').trim(),
        ...deps,
    });
    if (!owns.ok) {
        return { scope, args: scopePrefix(scope), unit, pid, reason: owns.reason };
    }
    // argv correcto: prefijo de bus, `--no-ask-password`, verbo, unidad.
    return {
        scope,
        args: [...scopePrefix(scope), NO_ASK_PASSWORD],
        unit,
        pid,
        reason: owns.reason,
    };
}

/**
 * ¿Hay que gestionar esta unit con `systemctl` y en que ambito?
 *
 * Devuelve `null` cuando NO se puede demostrar que la unit sea nuestra: en
 * ese caso los llamadores NO deben invocar `systemctl` en absoluto (ni para
 * leer ni para reiniciar). Cuando devuelve una accion, `args` + verbo forman
 * el argv completo y ya llevan `--no-ask-password`, de modo que un fallo de
 * autorizacion sea inmediato y no genere dialogo.
 *
 * @param {string} unit
 * @param {object} [opts]
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {string|null} [opts.lockPath]
 * @param {{execFileSync?: typeof execFileSync, procRoot?: string, procPath?: string,
 *          procCgroup?: string, props?: Record<string,string>|null,
 *          invocationId?: string}} [opts.deps]
 * @returns {{scope: 'user'|'system', args: string[], unit: string,
 *            pid: number|null, reason: string}|null}
 */
function systemdUnitAction(unit, { env = process.env, lockPath = null, deps = {} } = {}) {
    if (!unit) return null;
    const plan = planUnitAction(unit, { env, lockPath, deps });
    if (plan.scope === 'none') return null;
    if (plan.reason !== 'cgroup-coincide'
        && plan.reason !== 'mainpid-coincide'
        && plan.reason !== 'invocation-coincide') return null;
    return plan;
}

/**
 * Construye el argv final de una llamada a `systemctl` para un verbo dado.
 * Verbo antes de la unidad; prefijo de bus y `--no-ask-password` primero.
 *
 * @param {{scope: 'user'|'system', args: string[], unit: string}} action
 * @param {string} verb
 * @returns {string[]}
 */
function systemctlArgv(action, verb) {
    return [...action.args, verb, action.unit];
}

/**
 * Ejecuta un verbo de `systemctl` de forma NO INTERACTIVA. Si falta
 * autorizacion, el comando falla sin abrir dialogos y el error se propaga
 * al llamador (que debe comunicarlo).
 *
 * @param {{scope: 'user'|'system', args: string[], unit: string}} action
 * @param {string} verb
 * @param {object} [opts]
 * @param {(cmd: string, args: string[], cb: (e: Error|null, out: string, err: string) => void) => any} [opts.execFile]
 * @returns {Promise<{ok: boolean, stdout?: string, error?: string}>}
 */
function runSystemctl(action, verb, { execFile: runAsync = execFile } = {}) {
    const argv = systemctlArgv(action, verb);
    return new Promise((resolve) => {
        try {
            runAsync('systemctl', argv, (e, stdout, stderr) => {
                if (e) {
                    resolve({ ok: false, error: String(stderr || e.message || e).trim() });
                    return;
                }
                resolve({ ok: true, stdout: String(stdout || '').trim() });
            });
        } catch (e) {
            resolve({ ok: false, error: e instanceof Error ? e.message : String(e) });
        }
    });
}

/**
 * Lectura sincrónica de un verbo de `systemctl` (no interactiva).
 *
 * @param {{scope: 'user'|'system', args: string[], unit: string}} action
 * @param {string} verb
 * @param {object} [opts]
 * @param {(cmd: string, args: string[]) => {toString(): string}} [opts.execFileSync]
 * @returns {{ok: boolean, stdout?: string, error?: string}}
 */
function runSystemctlSync(action, verb, { execFileSync: runSync = execFileSync } = {}) {
    try {
        const out = runSync('systemctl', systemctlArgv(action, verb), {
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 5000,
        }).toString().trim();
        return { ok: true, stdout: out };
    } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
}

module.exports = {
    gatewayUnit,
    brainUnit,
    detectSystemdScope,
    readLockPid,
    readProcCgroup,
    readUnitProperties,
    unitOwnsProcess,
    planUnitAction,
    systemdUnitAction,
    systemctlArgv,
    runSystemctl,
    runSystemctlSync,
    NO_ASK_PASSWORD,
};
