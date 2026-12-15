// @ts-check
/**
 * 📚 CATÁLOGO ÚNICO DE COMANDOS ADMIN.
 *
 * Fuente de verdad de metadatos: clave canónica, categoría, descripción corta,
 * uso completo, ejemplos, aliases, si es destructivo y en qué superficies está
 * disponible. De aquí se derivan:
 *   - COMMAND_USAGE / usageOf / syntaxError (commandHelpers.js)
 *   - el menú de `/e` (buildMenu)
 *   - el menú del bot de Telegram (telegramService.js)
 *   - el catálogo que consume la consola del panel (GET /commands)
 *
 * No depende de services ni de handlers: evita ciclos. Los módulos de
 * `commands/*.js` usan `def(key, run)` para adjuntar su handler sin repetir
 * aliases. Añadir un comando = añadir una entrada aquí + su `def(...)`.
 */

/** @typedef {'control'|'access'|'contacts'|'profiles'|'broadcast'|'system'} CommandCategory */

/**
 * @typedef {Object} CommandEntry
 * @property {string} key
 * @property {CommandCategory} category
 * @property {string} description
 * @property {string} usage
 * @property {string[]} aliases
 * @property {string[]} [examples]
 * @property {boolean} [destructive]
 * @property {Array<'whatsapp'|'telegram'|'panel'>} [surfaces]
 */

/** @type {Record<CommandCategory,string>} */
const CATEGORY_LABELS = {
    control: 'Conversación e IA',
    access: 'Acceso y listas',
    contacts: 'Contactos',
    profiles: 'Perfiles de IA',
    broadcast: 'Difusión',
    system: 'Sistema',
};

/** @type {CommandEntry[]} */
const COMMAND_CATALOG = [
    // ── Conversación e IA ────────────────────────────────────────────────
    {
        key: 'ia', category: 'control',
        description: 'Da el control del chat a la IA',
        usage: '/ia <numero_o_lid> — o responde (cita) un mensaje del cliente.\n\n*Ejemplo copiable:*\n```/a +56 9 4252 3669```',
        aliases: ['/ia', '/a', '/auto', '/unpause'],
        examples: ['/a +56 9 4252 3669'],
    },
    {
        key: 'humano', category: 'control',
        description: 'Toma control manual (pausa la IA del chat)',
        usage: '/humano <numero_o_lid> — pausa la IA por 24h (vuelve a neutro automáticamente) o responde (cita) un mensaje del cliente.\n\n*Ejemplo copiable:*\n```/h +56 9 4252 3669```',
        aliases: ['/humano', '/h', '/handoff'],
        examples: ['/h +56 9 4252 3669'],
    },
    {
        key: 'limpiar', category: 'control',
        description: 'Reinicia la memoria de IA de un chat',
        usage: '/limpiar <numero_o_lid> — o responde (cita) un mensaje del cliente.\n\n*Ejemplo copiable:*\n```/c +56 9 4252 3669```\n\n⚠️ No es un reset de fábrica: para eso usa `/reset-clean`.',
        aliases: ['/limpiar', '/c', '/reset'],
        examples: ['/c +56 9 4252 3669'],
    },

    // ── Acceso y listas ─────────────────────────────────────────────────
    {
        key: 'ignorar', category: 'access',
        description: 'Ignorar (bloquear) un contacto o la agenda',
        usage: '/ignorar <num|agenda|*> —\n\n*Ejemplos copiables:*\n```/i +56 9 4252 3669```\n```/i agenda```\n```/i *```',
        aliases: ['/ignorar', '/i', '/b', '/ignore'],
        examples: ['/i +56 9 4252 3669', '/i agenda', '/i *'],
    },
    {
        key: 'permitir', category: 'access',
        description: 'Permitir que un contacto hable con la IA',
        usage: '/permitir <numero_o_lid|agenda|*> —\n\n*Ejemplos copiables:*\n```/p +56 9 4252 3669```\n```/p agenda```\n```/p *```',
        aliases: ['/permitir', '/p', '/allow'],
        examples: ['/p +56 9 4252 3669', '/p agenda', '/p *'],
    },
    {
        key: 'quitar', category: 'access',
        description: 'Quitar un contacto de ambas listas',
        usage: '/quitar <numero_o_lid|agenda|*> —\n\n*Ejemplo copiable:*\n```/q +56 9 4252 3669```\n```/q agenda```',
        aliases: ['/quitar', '/q', '/remove', '/rem'],
        examples: ['/q +56 9 4252 3669', '/q agenda'],
    },
    {
        key: 'listas', category: 'access',
        description: 'Ver el modo global y las listas',
        usage: '/listas — muestra el Modo Global y las listas de Ignorados/Permitidos.',
        aliases: ['/listas', '/lista', '/l', '/list'],
    },

    // ── Contactos ───────────────────────────────────────────────────────
    {
        key: 'buscar', category: 'contacts',
        description: 'Buscar un contacto por nombre o número',
        usage: '/buscar <nombre_tel_o_lid> —\n\n*Ejemplos copiables:*\n```/s Pedro```\n```/s +56 9 4252 3669```',
        aliases: ['/buscar', '/s', '/search'],
        examples: ['/s Pedro', '/s +56 9 4252 3669'],
    },
    {
        key: 'nombre', category: 'contacts',
        description: 'Asignar un nombre de agenda a un contacto',
        usage: '/nombre <numero_o_lid> <nombre_agenda> —\n\n*Ejemplo copiable:*\n```/n +56 9 4252 3669 Pedro Pizzería```',
        aliases: ['/nombre', '/n', '/name', '/alias'],
        examples: ['/n +56 9 4252 3669 Pedro Pizzería'],
    },
    {
        key: 'contactos', category: 'contacts',
        description: 'Ver el total y los últimos activos',
        usage: '/contactos — muestra el total de contactos registrados, en agenda y en handoff.',
        aliases: ['/contactos', '/lc', '/contacts'],
    },
    {
        key: 'sincronizar', category: 'contacts',
        description: 'Re-leer la agenda de WhatsApp',
        usage: '/sincronizar — re-lee la agenda de WhatsApp y actualiza la base de contactos (delta, con caché 24h).',
        aliases: ['/sincronizar', '/sync', '/resync'],
    },
    {
        key: 'exportar', category: 'contacts',
        description: 'Exportar la libreta de contactos',
        usage: '/exportar — exporta la libreta de contactos (estado por contacto).',
        aliases: ['/exportar', '/export'],
    },

    // ── Perfiles de IA ──────────────────────────────────────────────────
    {
        key: 'perfil', category: 'profiles',
        description: 'Ver, asignar, exportar o eliminar perfiles',
        usage: '/perfil <key> (global) | /perfil <key> <num> (contacto) | /perfil ver <key> | /perfil exportar <key> | /perfil eliminar <key>',
        aliases: ['/perfil', '/pf', '/profile'],
        examples: ['/perfil ver default', '/perfil exportar default'],
    },
    {
        key: 'update', category: 'profiles',
        description: 'Actualizar un perfil desde un archivo .md',
        usage: 'cita un archivo `.md` y escribe `/update` (o envíalo con caption `/update`).\n\n*Exportar un perfil para editar:* `/perfil exportar <key>`',
        aliases: ['/update', '/upd', '/import'],
    },

    // ── Difusión ────────────────────────────────────────────────────────
    {
        key: 'broadcast', category: 'broadcast',
        description: 'Enviar un mensaje a la agenda',
        usage: '/broadcast <texto> — envía un mensaje a la agenda (excepto ignorados/handoff).\n• `/broadcast on` activa • `/broadcast off` desactiva • `/broadcast cancelar` • `/broadcast estado`',
        aliases: ['/broadcast', '/difundir', '/masivo', '/bd'],
        examples: ['/broadcast on', '/broadcast estado'],
    },
    {
        key: 'programar', category: 'broadcast',
        description: 'Programar un broadcast para más tarde',
        usage: '/programar <HH:MM> <texto> — programa un broadcast (ej: `/programar 20:30 Recordatorio de mañana`). Requiere `/broadcast on`.',
        aliases: ['/programar', '/agendar', '/schedule'],
        examples: ['/programar 20:30 Recordatorio de mañana'],
    },

    // ── Sistema ─────────────────────────────────────────────────────────
    {
        key: 'pausar', category: 'system',
        description: 'Pausar la IA para todos los chats',
        usage: '/pausar — pausa la IA para TODOS los clientes (kill-switch global). Usa /reanudar para volver.',
        aliases: ['/pausar', '/pg', '/pause', '/stop'],
    },
    {
        key: 'reanudar', category: 'system',
        description: 'Reanudar la IA tras una pausa',
        usage: '/reanudar — reanuda la IA para todos los clientes (tras /pausar).',
        aliases: ['/reanudar', '/ag', '/resume', '/start', '/run'],
    },
    {
        key: 'estado', category: 'system',
        description: 'Resumen del bot, listas y menú',
        usage: '/estado — resumen del bot, perfil, listas y menú completo de comandos.',
        aliases: ['/estado', '/e', '/menu', '/status', '/help', '/admin'],
    },
    {
        key: 'info', category: 'system',
        description: 'Datos de conexión del admin',
        usage: '/info — muestra el teléfono, LID, país y JID actual del administrador.',
        aliases: ['/info', '/whoami'],
    },
    {
        key: 'seguir', category: 'system',
        description: 'Seguir actividad de un contacto (presencia)',
        usage: '/seguir <numero> — observa presencia/teclado/voz y envía informe cada 24 h.\n• `/seguir <num> ahora` — informe inmediato\n• `/seguir <num> off` — detener\n• `/seguir` — listar seguimientos\nTambién funciona respondiendo (citando) un mensaje del contacto.',
        aliases: ['/seguir', '/sig', '/vigilar'],
        examples: ['/seguir +56 9 4252 3669', '/seguir +56 9 4252 3669 ahora', '/seguir'],
    },
    {
        key: 'init', category: 'system',
        description: 'Guía rápida de inicio',
        usage: '/init — guía rápida de inicio para el admin.',
        aliases: ['/init', '/startguide', '/guia'],
    },
    {
        key: 'reset-clean', category: 'system',
        description: 'Reset limpio de fábrica (destructivo)',
        usage: '/reset-clean — reset limpio (fábrica): borra TODO el estado (sesión, agenda, configuración, colas, memoria y logs) y reinicia; la app queda recién instalada (perfiles SOUL se conservan). Confirma escribiendo la palabra mágica tras el timer de lectura.',
        aliases: ['/reset-clean', '/fclean'],
        destructive: true,
        examples: ['/reset-clean'],
    },
];

/** @type {Map<string, CommandEntry>} */
const BY_KEY = new Map(COMMAND_CATALOG.map(entry => [entry.key, entry]));

/** @type {Record<string,string>} */
const COMMAND_USAGE = Object.fromEntries(COMMAND_CATALOG.map(entry => [entry.key, entry.usage]));

/**
 * Adjunta el handler a un comando del catálogo sin repetir aliases.
 * @param {string} key
 * @param {(ctx: any) => any} run
 */
function def(key, run) {
    const entry = BY_KEY.get(key);
    if (!entry) throw new Error(`Comando no catalogado: ${key}`);
    return { key, aliases: entry.aliases.slice(), run };
}

/** @param {string} key */
function getEntry(key) {
    return BY_KEY.get(key) || null;
}

/**
 * Menú agrupado por categoría. Incluye aliases compactos para que sean
 * descubribles sin perder maniobrabilidad.
 * @param {string[]} [only]
 * @param {{includeAliases?: boolean}} [options]
 */
function buildMenu(only, options = {}) {
    const includeAliases = options.includeAliases !== false;
    const keys = only || COMMAND_CATALOG.map(entry => entry.key);
    /** @type {Map<CommandCategory, CommandEntry[]>} */
    const groups = new Map();
    for (const key of keys) {
        const entry = BY_KEY.get(key);
        if (!entry) continue;
        const list = groups.get(entry.category) || [];
        list.push(entry);
        groups.set(entry.category, list);
    }
    /** @type {string[]} */
    const blocks = [];
    for (const [category, entries] of groups) {
        const lines = entries.map(entry => {
            const aliasText = includeAliases && entry.aliases.length > 1
                ? ` (${entry.aliases.slice(1).map(a => a.replace(/^\//, '')).join(' · ')})`
                : '';
            const flag = entry.destructive ? ' ⚠️' : '';
            return `• \`/${entry.key}\`${aliasText} — ${entry.description}${flag}`;
        });
        blocks.push(`┌ ${CATEGORY_LABELS[category] || category}\n${lines.join('\n')}`);
    }
    return blocks.join('\n\n');
}

/**
 * Lista serializable para el endpoint `/commands` y la consola del panel.
 */
function listCommandCatalog() {
    return COMMAND_CATALOG.map(entry => ({
        key: entry.key,
        category: entry.category,
        categoryLabel: CATEGORY_LABELS[entry.category] || entry.category,
        description: entry.description,
        usage: entry.usage,
        aliases: entry.aliases.slice(),
        examples: (entry.examples || []).slice(),
        destructive: entry.destructive === true,
        surfaces: (entry.surfaces || ['whatsapp', 'telegram', 'panel']).slice(),
    }));
}

/**
 * Menú del bot de Telegram derivado del catálogo (sin aliases, descripción
 * corta). Telegram limita la descripción a 100 caracteres.
 */
function telegramMenuCommands() {
    return COMMAND_CATALOG
        .filter(entry => !entry.surfaces || entry.surfaces.includes('telegram'))
        .map(entry => ({ command: entry.key, description: entry.description.slice(0, 100) }));
}

/** Distancia de Levenshtein (iterativa, O(n*m) temporal). */
function levenshtein(a, b) {
    const rows = a.length + 1;
    const cols = b.length + 1;
    let prev = new Array(cols);
    for (let j = 0; j < cols; j++) prev[j] = j;
    for (let i = 1; i < rows; i++) {
        const curr = new Array(cols);
        curr[0] = i;
        for (let j = 1; j < cols; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        }
        prev = curr;
    }
    return prev[cols - 1];
}

/**
 * Sugiere el comando canónico más cercano para un typo.
 * @param {string} input
 * @returns {string|null}
 */
function findClosest(input) {
    const normalized = String(input || '').trim().replace(/^\//, '').toLowerCase();
    if (normalized.length < 3) return null;
    /** @type {Array<{key:string, alias:string}>} */
    const candidates = [];
    for (const entry of COMMAND_CATALOG) {
        candidates.push({ key: entry.key, alias: entry.key });
        for (const alias of entry.aliases) {
            candidates.push({ key: entry.key, alias: alias.replace(/^\//, '') });
        }
    }
    /** @type {string|null} */
    let best = null;
    /** @type {number} */
    let bestDistance = Infinity;
    for (const candidate of candidates) {
        const distance = levenshtein(normalized, candidate.alias);
        if (distance < bestDistance) {
            bestDistance = distance;
            best = candidate.key;
        }
    }
    const threshold = Math.max(1, Math.floor(normalized.length / 3));
    return bestDistance <= threshold ? best : null;
}

module.exports = {
    CATEGORY_LABELS,
    COMMAND_CATALOG,
    COMMAND_USAGE,
    def,
    getEntry,
    buildMenu,
    listCommandCatalog,
    telegramMenuCommands,
    findClosest,
};