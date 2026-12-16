import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App, { createAppQueryClient } from '../../app/App';

const actorId = '11111111-1111-4111-8111-111111111111';
const session = {
  actor: { id: actorId, displayName: 'Operador', capabilities: ['conversations:read', 'admin:write'] },
  policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
  snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
};

const LABELS: Record<string, string> = {
  'persona.enabled': 'Activar persona virtual',
  'persona.mode': 'Modo de persona',
  'persona.disclosure': 'Política de divulgación',
  'persona.double.consent': 'Consentimiento del dueño (modo doble)',
  'persona.double.legal_review': 'Revisión legal de divulgación (modo doble)',
  'persona.memory.enabled': 'Activar memoria contextual por contacto',
  'persona.context.max_tokens': 'Tokens máximos de contexto',
  'persona.context.max_messages': 'Mensajes máximos de contexto',
  'persona.guard.enabled': 'Activar guardia de persona (OOC)',
  'persona.guard.events_retention_days': 'Retención de eventos de guardia'
};

function item(key: string, value: number | boolean | string, source = 'default', extra: Record<string, unknown> = {}) {
  return {
    key, value, defaultValue: value, source, restartRequired: false,
    group: key.startsWith('persona.context') ? 'context' : key.startsWith('persona.memory') ? 'memory' : key.startsWith('persona.guard') ? 'guard' : key === 'persona.enabled' ? 'activation' : 'identity',
    kind: typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'integer' : 'enum',
    label: LABELS[key] ?? key, description: 'Descripción de prueba', ...extra
  };
}

function policyItems(overrides: Record<string, { value?: number | boolean | string; source?: string }> = {}) {
  const base = [
    item('persona.enabled', false),
    item('persona.mode', 'assistant', 'default', {
      options: [
        { value: 'assistant', label: 'Asistente declarado' },
        { value: 'persona', label: 'Personaje ficticio' },
        { value: 'double', label: 'Doble digital del dueño' },
        { value: 'hybrid', label: 'Híbrido dueño + IA' }
      ],
      enum: ['assistant', 'persona', 'double', 'hybrid']
    }),
    item('persona.disclosure', 'always', 'derived', {
      options: [
        { value: 'always', label: 'Siempre' },
        { value: 'on_direct_question', label: 'Si preguntan directamente' },
        { value: 'never_except_safety', label: 'Nunca, salvo seguridad' }
      ],
      enum: ['always', 'on_direct_question', 'never_except_safety']
    }),
    item('persona.double.consent', false),
    item('persona.double.legal_review', false),
    item('persona.memory.enabled', false),
    item('persona.context.max_tokens', 5000, 'env', { min: 1000, max: 64000, integer: true, unit: 'tokens' }),
    item('persona.context.max_messages', 300, 'default', { min: 20, max: 1000, integer: true, unit: 'mensajes' }),
    item('persona.guard.enabled', false),
    item('persona.guard.events_retention_days', 90, 'default', { min: 7, max: 180, integer: true, unit: 'días' })
  ];
  return base.map(entry => overrides[entry.key] ? { ...entry, ...overrides[entry.key] } : entry);
}

function jsonResponse(value: unknown, statusCode = 200) {
  return new Response(JSON.stringify(value), { status: statusCode, headers: { 'content-type': 'application/json' } });
}

function installPersonaApi(options: { canManage?: boolean; patchStatus?: number; patchDetails?: unknown; policyVersion?: number; items?: ReturnType<typeof policyItems> } = {}) {
  const calls: Array<{ path: string; method: string; body: unknown }> = [];
  let policyVersion = options.policyVersion ?? 1;
  let items = options.items ?? policyItems();
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://panel.local');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) as { updates?: Array<{ key: string; value: unknown }>; resetKeys?: string[] } : null;
    calls.push({ path: url.pathname, method, body });
    if (url.pathname === '/api/v1/session') {
      return jsonResponse(options.canManage === false
        ? { ...session, actor: { ...session.actor, capabilities: ['conversations:read'] } }
        : session);
    }
    if (url.pathname === '/api/v1/persona/policy' && method === 'GET') {
      return jsonResponse({ schemaVersion: 1, policyVersion, items });
    }
    if (url.pathname === '/api/v1/persona/policy' && method === 'PATCH') {
      if (options.patchStatus && options.patchStatus !== 200) {
        return jsonResponse({ error: { code: 'VALIDATION_ERROR', message: 'Rechazado', requestId: 'req-1', details: options.patchDetails } }, options.patchStatus);
      }
      for (const update of body?.updates ?? []) {
        items = items.map(entry => entry.key === update.key ? { ...entry, value: update.value as string | number | boolean, source: 'runtime' } : entry);
      }
      for (const key of body?.resetKeys ?? []) {
        items = items.map(entry => entry.key === key ? { ...entry, value: entry.defaultValue, source: 'default' } : entry);
      }
      policyVersion += 1;
      return jsonResponse({ schemaVersion: 1, policyVersion, items });
    }
    if (url.pathname === '/api/v1/persona/presets') {
      return jsonResponse({ items: [{
        id: 'conversacional', label: 'Conversacional', description: 'Más contexto y memoria.',
        values: [
          { key: 'persona.context.max_messages', value: 600 },
          { key: 'persona.context.max_tokens', value: 12000 }
        ]
      }] });
    }
    if (url.pathname === '/api/v1/persona/audit') return jsonResponse({ items: [] });
    return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls };
}

function renderPersona() {
  window.history.replaceState({}, '', '/inbox/persona');
  return render(<App queryClient={createAppQueryClient()} />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/inbox/');
});

describe('política de persona (P1)', () => {
  it('muestra el modo y guarda activadores en caliente desde la UI', async () => {
    const user = userEvent.setup();
    const { calls } = installPersonaApi();
    renderPersona();

    expect(await screen.findByRole('heading', { name: 'Persona' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Persona' })).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByRole('button', { name: /Asistente declarado/ })).toHaveAttribute('aria-pressed', 'true');
    const enabledSwitch = screen.getByRole('switch', { name: 'Activar persona virtual' });
    expect(enabledSwitch).toHaveAttribute('aria-checked', 'false');
    await user.click(enabledSwitch);
    await user.click(screen.getByRole('button', { name: /Personaje ficticio/ }));
    await user.click(screen.getByRole('button', { name: /Guardar 2 cambio/ }));

    const patch = calls.find(call => call.method === 'PATCH');
    expect(patch?.body).toEqual({
      expectedVersion: 1,
      updates: [
        { key: 'persona.enabled', value: true },
        { key: 'persona.mode', value: 'persona' }
      ]
    });
    expect(await screen.findByText(/Se guardaron 2 cambio/)).toBeInTheDocument();
  });

  it('exige consentimiento antes de guardar modo doble y permite marcar la revisión legal', async () => {
    const user = userEvent.setup();
    const { calls } = installPersonaApi();
    renderPersona();

    await user.click(await screen.findByRole('button', { name: /Doble digital del dueño/ }));
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));
    expect(await screen.findByText('El modo doble requiere consentimiento del dueño.')).toBeInTheDocument();
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);

    await user.click(screen.getByRole('switch', { name: 'Consentimiento del dueño (modo doble)' }));
    await user.click(screen.getByRole('button', { name: /Guardar 2 cambio/ }));
    const patch = calls.find(call => call.method === 'PATCH');
    expect(patch?.body).toEqual({
      expectedVersion: 1,
      updates: [
        { key: 'persona.mode', value: 'double' },
        { key: 'persona.double.consent', value: true }
      ]
    });
  });

  it('permite restaurar un valor runtime y muestra errores de validación del servidor', async () => {
    const user = userEvent.setup();
    const { calls } = installPersonaApi({
      items: policyItems({ 'persona.context.max_tokens': { value: 12000, source: 'runtime' } })
    });
    renderPersona();

    const restore = await screen.findByRole('button', { name: 'Restaurar Tokens máximos de contexto al valor efectivo' });
    await user.click(restore);
    const patch = calls.find(call => call.method === 'PATCH');
    expect(patch?.body).toEqual({ expectedVersion: 1, resetKeys: ['persona.context.max_tokens'] });
  });

  it('expone los errores 422 por campo y conserva el borrador', async () => {
    const user = userEvent.setup();
    installPersonaApi({ patchStatus: 422, patchDetails: [
      { field: 'persona.context.max_messages', reason: 'Valor por encima del máximo.' }
    ] });
    renderPersona();
    const input = await screen.findByLabelText('Mensajes máximos de contexto');
    await user.clear(input);
    await user.type(input, '600');
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));
    expect(await screen.findByText('Valor por encima del máximo.')).toBeInTheDocument();
    expect(input).toHaveValue(600);
  });

  it('avisa del conflicto de versión y bloquea el guardado hasta recargar', async () => {
    const user = userEvent.setup();
    installPersonaApi({ patchStatus: 409 });
    renderPersona();
    await user.click(await screen.findByRole('switch', { name: 'Activar persona virtual' }));
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));
    expect(await screen.findByText(/La política cambió mientras guardabas/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Guardar 1 cambio/ })).toBeDisabled();
  });

  it('carga un preset en el borrador con vista previa y solo guarda al confirmar', async () => {
    const user = userEvent.setup();
    const { calls } = installPersonaApi();
    renderPersona();

    await user.click(await screen.findByRole('button', { name: /Conversacional/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Preset Conversacional' });
    expect(dialog).toHaveTextContent('Mensajes máximos de contexto');
    expect(dialog).toHaveTextContent('Tokens máximos de contexto');
    await user.click(screen.getByRole('button', { name: 'Cargar en el borrador' }));
    expect(screen.getByRole('button', { name: /Guardar 2 cambio/ })).toBeEnabled();
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);
    await user.click(screen.getByRole('button', { name: /Guardar 2 cambio/ }));
    const patch = calls.find(call => call.method === 'PATCH');
    expect(patch?.body).toEqual({
      expectedVersion: 1,
      updates: [
        { key: 'persona.context.max_messages', value: 600 },
        { key: 'persona.context.max_tokens', value: 12000 }
      ]
    });
  });

  it('muestra solo el aviso de permisos a sesiones sin admin:write', async () => {
    const { calls } = installPersonaApi({ canManage: false });
    renderPersona();
    expect(await screen.findByText('Se requiere permiso administrativo')).toBeInTheDocument();
    await waitFor(() => expect(calls.some(call => call.path === '/api/v1/persona/policy')).toBe(false));
  });
});
