// @ts-check
// Sub-router de perfiles (`/v1/profiles`, `/v1/profiles/inheritance`) extraído de
// sessionApi.js. Recibe getProfiles/getPolicy/archive y los helpers de frontera
// por inyección; `assertValid`/`validate`/`BoundaryError` se importan aquí.

const { assertValid, validate } = require('@sdk-bot/contracts');
const { BoundaryError } = require('../lib/httpBoundary');

function createProfilesRouter(deps) {
    const {
        getProfiles, getPolicy, archive, send, invalid, parseQuery, safeString, rejectQuery,
        encodeCursor, decodeCursor, requireEpoch
    } = deps;

    return async function routeProfiles(req, res, context, pathname) {
        if (req.method === 'GET' && pathname === '/v1/profiles') {
            rejectQuery(req);
            const profiles = await getProfiles();
            const items = (Array.isArray(profiles) ? profiles : []).flatMap(profile => {
                if (!profile || typeof profile !== 'object' || typeof profile.key !== 'string'
                    || !/^[A-Za-z0-9_.-]{1,80}$/.test(profile.key)) return [];
                const name = safeString(typeof profile.nombre === 'string' ? profile.nombre
                    : typeof profile.name === 'string' ? profile.name : profile.key) || profile.key;
                const description = safeString(typeof profile.descripcion === 'string' ? profile.descripcion
                    : typeof profile.description === 'string' ? profile.description : '') || undefined;
                return [{ key: profile.key, name: Array.from(name).slice(0, 100).join(''),
                    ...(description ? { description: Array.from(description).slice(0, 500).join('') } : {}) }];
            }).sort((left, right) => left.key.localeCompare(right.key)).slice(0, 200);
            return send(res, 200, assertValid('AutomationProfilesResponse', { items }), context.requestId);
        }
        if (req.method === 'GET' && pathname === '/v1/profiles/inheritance') {
            const query = parseQuery(req, 'ProfileInheritanceQuery');
            const limit = query.limit ?? 50;
            const policy = getPolicy();
            const globalProfileKey = policy.globalProfileKey || 'default';
            const startSnapshot = await archive.snapshot();
            let position = null;
            if (query.cursor) {
                const cursor = decodeCursor(query.cursor, 'profile-inheritance');
                requireEpoch(cursor, startSnapshot);
                if (!cursor.snapshot || cursor.snapshot.seq !== startSnapshot.seq) {
                    throw new BoundaryError(410, 'CURSOR_EXPIRED', 'La herencia cambió; vuelve a cargar la vista.');
                }
                assertValid('EventCursor', cursor.snapshot);
                const candidate = cursor.position;
                if (!candidate || !validate('Id', candidate.id).valid) throw invalid('Cursor inválido.');
                position = candidate;
            }
            // El resumen de herencia es accionable: solo conversaciones abiertas.
            const rows = await archive.conversationRows({ before: position, limit: limit + 1, lifecycle: 'open' });
            const hasMore = rows.length > limit;
            const pageRows = hasMore ? rows.slice(0, limit) : rows;
            const items = pageRows.map(row => ({
                conversationId: row.id,
                profileKey: row.profile_key ?? null,
                effectiveProfileKey: row.profile_key || globalProfileKey,
                source: row.profile_key ? 'override' : 'global'
            }));
            const endSnapshot = await archive.snapshot();
            if (endSnapshot.dataEpoch !== startSnapshot.dataEpoch || endSnapshot.seq !== startSnapshot.seq) {
                throw new BoundaryError(410, 'CURSOR_EXPIRED', 'La herencia cambió durante la lectura; vuelve a cargarla.');
            }
            const last = pageRows.at(-1);
            const nextPosition = hasMore && last ? { lastActivityAt: last.last_activity_at, id: last.id } : null;
            const nextCursor = nextPosition ? encodeCursor({ v: 1, kind: 'profile-inheritance',
                epoch: startSnapshot.dataEpoch, snapshot: startSnapshot, position: nextPosition }) : null;
            const body = assertValid('ProfileInheritanceResponse', { items, nextCursor, snapshot: startSnapshot });
            return send(res, 200, body, context.requestId);
        }
        return undefined;
    };
}

module.exports = { createProfilesRouter };