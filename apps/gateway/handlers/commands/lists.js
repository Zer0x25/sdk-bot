/**
 * 🛡️ CATEGORÍA 2: SEGURIDAD Y LISTAS — PERMITIDOS Y BLOQUEADOS (/ignorar /permitir /quitar /listas)
 */
const { getContactsDB } = require('../../services/db');
const { setNumberState, updateAllAgendaContacts } = require('../../services/stateService');
const { resolveTarget, syntaxError, getGlobalMode, summarizeListCounts, whatsappTargetContext } = require('../commandHelpers');
const { def } = require('../commandCatalog');

async function agendaCommandResult(accessPolicy, targetAdapter) {
    const res = await updateAllAgendaContacts(accessPolicy, whatsappTargetContext(targetAdapter));
    const labels = {
        ignored: ['Ignorado Masivo de Agenda Ejecutado', 'Ignorados', '🚫'],
        allowed: ['Permitidos Masivos de Agenda Ejecutado', 'Permitidos', '✅'],
        neutral: ['Neutros Masivos de Agenda Ejecutado (según modo global)', 'Neutros', '🔄']
    };
    const [title, label, icon] = labels[accessPolicy];
    const total = res.targetCount ?? 0;
    return `${icon} *${title}:*\nSe actualizaron *${res.addedCount || 0}* contactos de tu libreta a la Lista de ${label}.\nTotal ${label.toLowerCase()} en lista: *${total}*.${res.ambiguous ? `\n⚠️ *${res.ambiguous}* identidad(es) quedaron sin cambios por ambigüedad.` : ''}`;
}

async function runIgnorar({ queryParam, targetAdapter }) {
    if (!queryParam) return resolveTarget(null, 'ignorar').error;

    if (queryParam.toLowerCase() === 'agenda') {
        return agendaCommandResult('ignored', targetAdapter);
    }

    if (queryParam === '*' || queryParam.toLowerCase() === 'all') {
        const res = await setNumberState('*', 'ignored');
        return `🔒 *Modo Global Cambiado:* ${res.message}.\nLa IA estará en *Modo Estricto (Whitelist)*. Solo responderá a los números explícitamente permitidos.`;
    }

    const t = resolveTarget(queryParam, 'ignorar');
    if (!t.ok) return t.error;
    const res = await setNumberState(t.targetId, 'ignored', whatsappTargetContext(targetAdapter));
    if (res.success) {
        return `🚫 ID/Número \`${res.target}\` asignado a la *Lista de Ignorados* (reubicado de permitidos si existía).`;
    }
    return syntaxError('ignorar', `No pude ignorar *${t.targetId}*.`);
}

async function runPermitir({ queryParam, targetAdapter }) {
    if (!queryParam) return resolveTarget(null, 'permitir').error;

    if (queryParam.toLowerCase() === 'agenda') {
        return agendaCommandResult('allowed', targetAdapter);
    }

    if (queryParam === '*' || queryParam.toLowerCase() === 'all') {
        const res = await setNumberState('*', 'allowed');
        return `🌐 *Modo Global Cambiado:* ${res.message}.\nLa IA responderá a todos los clientes por defecto (excepto los que estén en la Lista de Ignorados).`;
    }

    const t = resolveTarget(queryParam, 'permitir');
    if (!t.ok) return t.error;
    const res = await setNumberState(t.targetId, 'allowed', whatsappTargetContext(targetAdapter));
    if (res.success) {
        return `✅ ID/Número \`${res.target}\` asignado a la *Lista de Permitidos* (reubicado de ignorados si existía).`;
    }
    return syntaxError('permitir', `No pude permitir *${t.targetId}*.`);
}

async function runQuitar({ queryParam, targetAdapter }) {
    if (!queryParam) return resolveTarget(null, 'quitar').error;

    if (queryParam.toLowerCase() === 'agenda') {
        return agendaCommandResult('neutral', targetAdapter);
    }

    if (queryParam === '*') {
        await setNumberState('*', 'neutral');
        return `🔄 Comodín (\`*\`) removido de ambas listas. Transición a estado neutro.`;
    }

    const t = resolveTarget(queryParam, 'quitar');
    if (!t.ok) return t.error;
    const res = await setNumberState(t.targetId, 'neutral', whatsappTargetContext(targetAdapter));
    if (res.success) {
        return `🔄 ID/Número \`${res.target}\` removido de ambas listas. Regresado a *Estado 0 (Neutro)*.`;
    }
    return syntaxError('quitar', `No pude quitar *${t.targetId}* de las listas.`);
}

function runListas() {
    const dbListas = getContactsDB();

    const globalMode = getGlobalMode();
    let modeStr = "🌐 *Permitir a Todos por Defecto* (Atención Libre)";
    if (globalMode === 'ignored_all') modeStr = "🔒 *Ignorar a Todos por Defecto* (Modo Estricto / Whitelist)";

    const { ignored, allowed } = summarizeListCounts(dbListas);
    const listIgnored = Object.values(dbListas).filter(c => c.estado === 'ignorado');
    const listAllowed = Object.values(dbListas).filter(c => c.estado === 'permitido');

    const ignoredText = listIgnored.length ? listIgnored.map(c => {
        return `• \`${c.phone || c.lid}\`${c.savedName ? ` (${c.savedName})` : ''}`;
    }).join('\n') : "Ninguno";

    const allowedText = listAllowed.length ? listAllowed.map(c => {
        return `• \`${c.phone || c.lid}\`${c.savedName ? ` (${c.savedName})` : ''}`;
    }).join('\n') : "Ninguno";

    return `📋 *ESTADO DE LISTAS DE ATENCIÓN*\n━━━━━━━━━━━━━━━━━━━━━━\n` +
        `⚙️ *Modo Global:* ${modeStr}\n\n` +
        `🚫 *Lista de Ignorados (${ignored}):*\n${ignoredText}\n\n` +
        `✅ *Lista de Permitidos Explícitos (${allowed}):*\n${allowedText}\n━━━━━━━━━━━━━━━━━━━━━━\n` +
        `💡 *Usa \`/i <num|agenda|*>\`, \`/p <num|agenda|*>\` o \`/q <num|agenda|*>\`.*`;
}

module.exports = [
    def('ignorar', runIgnorar),
    def('permitir', runPermitir),
    def('quitar', runQuitar),
    def('listas', runListas)
];
