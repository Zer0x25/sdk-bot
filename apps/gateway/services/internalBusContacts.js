// @ts-check
/**
 * 👥 Dominio de contactos del bus interno (extraído de internalBus.js).
 *
 * Lista/detalle y cambios de estado/perfil expuestos por el panel. Recibe los
 * servicios de persistencia por inyección; no comparte estado con el resto del
 * bus. El comportamiento observable (orden, paginación, mensajes) se conserva.
 */

/** Mapea el valor de estado de ContactRecord o acción UI al stateType de setNumberState */
const ESTADO_TO_TYPE = {
    neutro: 'neutral',
    neutral: 'neutral',
    permitido: 'allowed',
    permitir: 'allowed',
    allowed: 'allowed',
    ignorado: 'ignored',
    ignorar: 'ignored',
    ignored: 'ignored',
    handoff: 'handoff'
};

/**
 * @param {object} deps
 * @param {() => Record<string, any>} deps.getContactsDB
 * @param {(digits:string) => string|null} deps.findKeyByDigits
 * @param {(key:string, stateType:any, context:{channel:string,accountId:string|null}) => Promise<any>} deps.setNumberState
 * @param {(key:string, perfil:string, context:{channel:string,accountId:string|null}) => Promise<any>} deps.setContactProfile
 */
function createContactStore(deps) {
    const { getContactsDB, findKeyByDigits, setNumberState, setContactProfile } = deps;

    /** @param {string} key @param {import('./contactsRepository.js').ContactRecord} c */
    function publicContact(key, c) {
        return {
            key,
            phone: c.phone || null,
            lid: c.lid || null,
            savedName: c.savedName || null,
            estado: c.estado || 'neutro',
            perfil: c.perfil || null,
            isContact: !!c.isContact,
            firstSeen: c.firstSeen || null,
            lastSeen: c.lastSeen || null
        };
    }

    /** @param {import('./contactsRepository.js').ContactRecord} c @param {string} q */
    function contactMatches(c, q) {
        if (!q) return true;
        const hay = [c.savedName, c.phone, c.lid].filter(Boolean).join(' ').toLowerCase();
        return hay.includes(q.toLowerCase());
    }

    /**
     * GET /contacts?q=&estado=&page=&limit=
     * @param {URLSearchParams} params
     */
    function listContacts(params) {
        const q = (params.get('q') || '').trim();
        const estado = (params.get('estado') || '').trim();
        const limit = Math.min(Math.max(Number(params.get('limit')) || 50, 1), 200);
        const page = Math.max(Number(params.get('page')) || 1, 1);

        let items = [];
        for (const [key, c] of Object.entries(getContactsDB())) {
            if (c && contactMatches(c, q) && (!estado || (c.estado || 'neutro') === estado)) {
                items.push(publicContact(key, c));
            }
        }
        items.sort((a, b) => (a.savedName || '').localeCompare(b.savedName || '') || a.key.localeCompare(b.key));

        const total = items.length;
        const slice = items.slice((page - 1) * limit, page * limit);
        return { total, page, limit, contacts: slice };
    }

    /** @param {string} key */
    function getContactDetail(key) {
        const clean = String(key).replace(/[^0-9]/g, '');
        if (!clean) return null;
        const found = findKeyByDigits(clean);
        if (!found) return null;
        return publicContact(found, getContactsDB()[found]);
    }

    /** @param {string} key @param {string} estado @param {{channel?:string,accountId?:string|null}} [context] */
    async function setContactEstado(key, estado, context = {}) {
        const stateType = ESTADO_TO_TYPE[estado];
        if (!stateType) return { success: false, message: `Estado inválido: ${estado}` };
        return setNumberState(key, stateType, { channel: context.channel || 'whatsapp', accountId: context.accountId || null });
    }

    /** @param {string} key @param {string} perfil @param {{channel?:string,accountId?:string|null}} [context] */
    async function setContactPerfil(key, perfil, context = {}) {
        if (perfil === '' || perfil === 'default' || perfil === 'none' || perfil === null) {
            return setContactProfile(key, 'default', { channel: context.channel || 'whatsapp', accountId: context.accountId || null });
        }
        if (!perfil || !/^[a-z0-9_-]{1,32}$/i.test(perfil)) {
            return { success: false, message: 'Perfil no válido' };
        }
        return setContactProfile(key, perfil, { channel: context.channel || 'whatsapp', accountId: context.accountId || null });
    }

    return { listContacts, getContactDetail, setContactEstado, setContactPerfil };
}

module.exports = { createContactStore };