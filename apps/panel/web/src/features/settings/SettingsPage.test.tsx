import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App, { createAppQueryClient } from '../../app/App';
import { CUSTOM_PRESETS_STORAGE_KEY } from './customPresets';

const actorId = '11111111-1111-4111-8111-111111111111';
const session = {
  actor: {
    id: actorId, displayName: 'Operador',
    capabilities: ['conversations:read', 'admin:write']
  },
  policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
  snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
};

function item(key: string, value: number | boolean | string, source = 'tuning', restartRequired = false) {
  return { key, value, source, restartRequired };
}

const config = {
  configVersion: 4,
  items: [
    item('GATEWAY_AFK_PROB', 0.05),
    item('GATEWAY_AFK_MIN_MS', 180000),
    item('GATEWAY_BUSY_PROB', 0.1, 'env'),
    item('GATEWAY_NORMAL_SHORT_MIN_MS', 5000),
    item('GATEWAY_BUBBLE_MAX_CHARS', 220),
    item('GATEWAY_PRESENCE_MAX_AGE_MS', 900000),
    item('STT_TIMEOUT_MS', 60000, 'tuning', true),
    item('GATEWAY_PRELOAD_ENABLED', false, 'tuning', true),
    item('GATEWAY_PRELOAD_ONLY_DIRECT', false),
    item('GATEWAY_PRELOAD_SOURCE', 'baileys')
  ]
};

function jsonResponse(value: unknown, statusCode = 200) {
  return new Response(JSON.stringify(value), { status: statusCode, headers: { 'content-type': 'application/json' } });
}

function installApi(options: {
  canManage?: boolean;
  patchStatus?: number;
  patchError?: string;
  patchDetails?: unknown;
  envShadow?: boolean;
  conflictOnce?: boolean;
  refreshVersion?: number;
  extraItems?: Array<{ key: string; min?: number; max?: number; integer?: boolean; atMostKey?: string; label?: string; source?: string; pendingRestart?: boolean }>;
  auditItems?: Array<{ actorId: string; action: string; key: string; oldValue: unknown; newValue: unknown; timestamp: string; requestId: string }>;
} = {}) {
    const calls: Array<{ path: string; method: string; body: unknown }> = [];
    let getConfigCalls = 0;
    let patchCalls = 0;
    let currentVersion = config.configVersion;
    let currentItems = config.items.map(entry => ({ ...entry, ...options.extraItems?.find(extra => extra.key === entry.key) }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://panel.local');
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) as { updates?: Array<{ key: string; value: unknown }> } : null;
      calls.push({ path: url.pathname, method, body });
      if (url.pathname === '/api/v1/session') {
        return jsonResponse(options.canManage === false
          ? { ...session, actor: { ...session.actor, capabilities: ['conversations:read'] } }
          : session);
      }
      if (url.pathname === '/api/v1/config' && method === 'GET') {
        getConfigCalls += 1;
        const responseVersion = options.refreshVersion && getConfigCalls > 1
          ? options.refreshVersion
          : currentVersion;
        return jsonResponse({ ...config, items: currentItems, configVersion: responseVersion });
      }
      if (url.pathname === '/api/v1/config' && method === 'PATCH') {
        patchCalls += 1;
        if (options.conflictOnce && patchCalls === 1) {
          currentVersion = options.refreshVersion ?? config.configVersion + 1;
          return jsonResponse({ error: { code: 'VERSION_CONFLICT', message: 'Versión obsoleta.', requestId: 'req-1' } }, 409);
        }
        if (options.patchStatus && options.patchStatus !== 200) {
          return jsonResponse({ error: { code: options.patchError ?? 'VALIDATION_ERROR', message: 'Rechazado', requestId: 'req-1', details: options.patchDetails } }, options.patchStatus);
        }
        if (body?.updates) {
          currentItems = currentItems.map(entry => {
            const update = body.updates?.find(candidate => candidate.key === entry.key);
            return update ? { ...entry, value: update.value as typeof entry.value, source: 'runtime' } : entry;
          });
        }
        currentVersion += 1;
        return jsonResponse({
          ...config,
          items: currentItems,
          configVersion: currentVersion,
          ...(options.envShadow ? { envOverrides: [{ key: 'GATEWAY_BUSY_PROB', value: 0.1, source: 'env' }] } : {})
        });
      }
      if (url.pathname === '/api/v1/config/audit') return jsonResponse({ items: options.auditItems ?? [] });
      if (url.pathname === '/api/restart' && method === 'POST') return jsonResponse({ ok: true, success: true, message: 'Reiniciando' });
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'No encontrado', requestId: 'req-1' } }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    return { calls, fetchMock };
}

function renderSettings() {
  window.history.replaceState({}, '', '/inbox/settings');
  return render(<App queryClient={createAppQueryClient()} />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.removeItem(CUSTOM_PRESETS_STORAGE_KEY);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  window.history.replaceState({}, '', '/inbox/');
});

describe('configuración en vivo (U2)', () => {
  it('guarda un preset con borrador editable, lo conserva al recargar y lo aplica por el flujo existente', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    const view = renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK');
    await user.clear(input);
    await user.type(input, '50');
    await user.type(screen.getByLabelText('Nombre del preset'), 'Turno noche');
    await user.click(screen.getByRole('button', { name: 'Guardar preset' }));

    const stored = JSON.parse(window.localStorage.getItem(CUSTOM_PRESETS_STORAGE_KEY) ?? '[]') as Array<{
      name: string; values: Record<string, unknown>;
    }>;
    expect(stored).toHaveLength(1);
    expect(stored[0].name).toBe('Turno noche');
    expect(stored[0].values.GATEWAY_AFK_PROB).toBe(0.5);
    expect(screen.getByText('Presets personalizados')).toBeInTheDocument();
    expect(screen.getByText(/1\/3/)).toBeInTheDocument();

    view.unmount();
    const reloadCalls = installApi();
    renderSettings();
    await screen.findByRole('button', { name: 'Aplicar Turno noche' });
    await user.click(screen.getByRole('button', { name: 'Aplicar Turno noche' }));
    expect(await screen.findByRole('dialog', { name: 'Preset Turno noche' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Aplicar preset' }));
    expect(reloadCalls.calls.find(call => call.method === 'PATCH')?.body).toEqual({
      expectedVersion: 4,
      updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.5 }]
    });
    expect(await screen.findByText(/Se aplicó el preset Turno noche/)).toBeInTheDocument();
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);
  });

  it('rechaza nombres vacíos y duplicados y permite eliminar un preset guardado', async () => {
    const user = userEvent.setup();
    installApi();
    renderSettings();
    await screen.findByLabelText('Probabilidad de pausa AFK');
    await user.click(screen.getByRole('button', { name: 'Guardar preset' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Escribe un nombre para el preset.');

    await user.type(screen.getByLabelText('Nombre del preset'), 'Mi ajuste');
    await user.click(screen.getByRole('button', { name: 'Guardar preset' }));
    expect(await screen.findByRole('button', { name: 'Aplicar Mi ajuste' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Nombre del preset'), 'mi AJUSTE');
    await user.click(screen.getByRole('button', { name: 'Guardar preset' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ya existe un preset con ese nombre.');
    expect(screen.getByRole('button', { name: 'Aplicar Mi ajuste' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Eliminar preset Mi ajuste' }));
    expect(screen.queryByRole('button', { name: 'Aplicar Mi ajuste' })).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(CUSTOM_PRESETS_STORAGE_KEY) ?? '[]')).toEqual([]);
  });

  it('restores a runtime value with resetKeys and no updates', async () => {
    const user = userEvent.setup();
    const { calls } = installApi({ extraItems: [{ key: 'GATEWAY_AFK_PROB', source: 'runtime' }] });
    renderSettings();
    await user.click(await screen.findByRole('button', { name: 'Restaurar Probabilidad de pausa AFK al valor efectivo' }));
    const patch = calls.find(call => call.method === 'PATCH');
    expect(patch?.body).toEqual({ expectedVersion: 4, resetKeys: ['GATEWAY_AFK_PROB'] });
    expect(await screen.findByText(/Se restauraron 1 ajuste/)).toBeInTheDocument();
  });

  it('groups audit entries by request with actor and relative time', async () => {
    installApi({ auditItems: [
      { actorId, action: 'update', key: 'GATEWAY_AFK_PROB', oldValue: 0.03, newValue: 0.05, timestamp: new Date().toISOString(), requestId: 'req-group' },
      { actorId, action: 'reset', key: 'GATEWAY_AFK_PROB', oldValue: 0.05, newValue: 0.03, timestamp: new Date().toISOString(), requestId: 'req-group' }
    ] });
    renderSettings();
    expect(await screen.findByText('2 cambio(s)')).toBeInTheDocument();
    expect(screen.getByText('Operador')).toBeInTheDocument();
    expect(screen.getByText('Restaurado')).toBeInTheDocument();
  });
  it('validates registry constraints before sending and retains the draft', async () => {
    const user = userEvent.setup();
    const { calls } = installApi({ extraItems: [{ key: 'GATEWAY_BUBBLE_MAX_CHARS', min: 200 }] });
    renderSettings();
    const input = await screen.findByLabelText('Tamaño máximo de cada globo');
    await user.clear(input);
    await user.type(input, '150');
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));
    expect(screen.getByText('Valor por debajo del mínimo.')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveValue(150);
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);
  });

  it('uses metadata from the API and rejects an inverted pair before PATCH', async () => {
    const user = userEvent.setup();
    const { calls } = installApi({ extraItems: [
      { key: 'GATEWAY_AFK_MIN_MS', atMostKey: 'GATEWAY_NORMAL_SHORT_MIN_MS', label: 'Mínimo desde API' }
    ] });
    renderSettings();
    const input = await screen.findByLabelText('Mínimo desde API');
    await user.clear(input);
    await user.type(input, '4');
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));
    expect(await screen.findAllByText('El mínimo no puede superar el máximo.')).toHaveLength(2);
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);
  });

  it('shows 422 field details accessibly and preserves the draft', async () => {
    const user = userEvent.setup();
    installApi({ patchStatus: 422, patchDetails: [
      { field: 'GATEWAY_AFK_PROB', reason: 'Valor rechazado.' },
      { field: 'GATEWAY_AFK_MIN_MS', reason: 'Revisa el intervalo.' },
      { field: 'UNKNOWN', reason: 'No se muestra.' },
      { field: 7, reason: 'Inválido.' }
    ] });
    renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK');
    await user.clear(input);
    await user.type(input, '50');
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));
    expect(await screen.findByText('Valor rechazado.')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(/Valor rechazado/);
    expect(screen.getByLabelText('Pausa AFK mínima')).toHaveAccessibleDescription(/Revisa el intervalo/);
    expect(input).toHaveValue(50);
    expect(screen.queryByText('No se muestra.')).not.toBeInTheDocument();
    await user.clear(input);
    await user.type(input, '40');
    expect(screen.queryByText('Valor rechazado.')).not.toBeInTheDocument();
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('reveals field errors hidden by filters without losing the draft', async () => {
    const user = userEvent.setup();
    installApi({ patchStatus: 422, patchDetails: [
      { field: 'GATEWAY_AFK_MIN_MS', reason: 'Revisa el intervalo.' }
    ] });
    renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK');
    await user.clear(input);
    await user.type(input, '50');
    await user.click(screen.getByRole('button', { name: 'Con cambios' }));
    expect(screen.queryByLabelText('Pausa AFK mínima')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));
    expect(await screen.findByText('Revisa el intervalo.')).toBeInTheDocument();
    expect(screen.getByLabelText('Probabilidad de pausa AFK')).toHaveValue(50);
  });

  it('does not load settings for a read-only session', async () => {
    const { calls } = installApi({ canManage: false });
    renderSettings();
    expect(await screen.findByText('Se requiere permiso administrativo')).toBeInTheDocument();
    expect(calls.every(call => call.path === '/api/v1/session')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Ágil' })).not.toBeInTheDocument();
  });

  it('applies a preset by PATCH with the current version and only editable keys', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderSettings();
    expect(await screen.findByText('Configuración efectiva — versión 4')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Ágil/ }));
    expect(screen.getByRole('dialog', { name: 'Preset Ágil' })).toBeInTheDocument();
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Aplicar preset' }));

    const patch = calls.find(call => call.method === 'PATCH');
    expect(patch).toBeDefined();
    const payload = patch?.body as { expectedVersion: number; updates: Array<{ key: string; value: unknown }> };
    expect(payload.expectedVersion).toBe(4);
    const keys = payload.updates.map(update => update.key);
    expect(keys).toContain('GATEWAY_AFK_PROB');
    expect(keys).toContain('GATEWAY_BUBBLE_MAX_CHARS');
    expect(keys).not.toContain('GATEWAY_BUSY_PROB'); // process.env gana
    expect(keys).not.toContain('STT_TIMEOUT_MS'); // requiere reinicio
    expect(payload.updates.find(update => update.key === 'GATEWAY_AFK_PROB')?.value).toBe(0);
    expect(await screen.findByText(/Se aplicó el preset Ágil/)).toBeInTheDocument();
  });

  it('derives the active preset from effective values and can undo it', async () => {
    const user = userEvent.setup();
    const calls: Array<{ path: string; method: string; body: unknown }> = [];
    let version = 4;
    let items = config.items;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://panel.local');
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) as { updates?: Array<{ key: string; value: unknown }> } : null;
      calls.push({ path: url.pathname, method, body });
      if (url.pathname === '/api/v1/session') return jsonResponse(session);
      if (url.pathname === '/api/v1/config' && method === 'GET') {
        return jsonResponse({ ...config, items, configVersion: version });
      }
      if (url.pathname === '/api/v1/config' && method === 'PATCH') {
        items = items.map(entry => {
          const update = body?.updates?.find(candidate => candidate.key === entry.key);
          return update ? { ...entry, value: update.value as typeof entry.value, source: 'runtime' } : entry;
        });
        version += 1;
        return jsonResponse({ ...config, items, configVersion: version });
      }
      if (url.pathname === '/api/v1/config/audit') return jsonResponse({ items: [] });
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'No encontrado', requestId: 'req-1' } }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderSettings();
    await screen.findByText('Configuración efectiva — versión 4');
    expect(document.querySelector('.settings-preset.is-active')?.textContent).toContain('Natural');

    await user.click(screen.getByRole('button', { name: /Ágil/ }));
    await user.click(screen.getByRole('button', { name: 'Aplicar preset' }));
    expect(await screen.findByText(/Se aplicó el preset Ágil/)).toBeInTheDocument();
    expect(document.querySelector('.settings-preset.is-active')?.textContent).toContain('Ágil');

    await user.click(screen.getByRole('button', { name: /Deshacer preset/ }));
    const undo = calls.filter(call => call.method === 'PATCH')[1];
    const payload = undo?.body as { expectedVersion: number; updates: Array<{ key: string; value: unknown }> };
    expect(payload.expectedVersion).toBe(5);
    expect(payload.updates).toEqual(expect.arrayContaining([
      { key: 'GATEWAY_AFK_PROB', value: 0.05 },
      { key: 'GATEWAY_NORMAL_SHORT_MIN_MS', value: 5000 },
      { key: 'GATEWAY_BUBBLE_MAX_CHARS', value: 220 }
    ]));
    expect(await screen.findByText(/Se deshizo el preset Ágil/)).toBeInTheDocument();
  });

  it('saves a percentage in human units but sends the canonical fraction', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK') as HTMLInputElement;
    expect(input.value).toBe('5');
    await user.clear(input);
    await user.type(input, '50');
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));
    const patch = calls.find(call => call.method === 'PATCH');
    const payload = patch?.body as { expectedVersion: number; updates: Array<{ key: string; value: unknown }> };
    expect(payload.expectedVersion).toBe(4);
    expect(payload.updates).toEqual([{ key: 'GATEWAY_AFK_PROB', value: 0.5 }]);
    expect(await screen.findByText(/Se guardaron 1 ajuste/)).toBeInTheDocument();
  });

  it('edits a duration in minutes and sends milliseconds', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderSettings();
    const input = await screen.findByLabelText('Pausa AFK mínima') as HTMLInputElement;
    expect(input.value).toBe('3');
    expect(screen.getByLabelText('Unidad de Pausa AFK mínima')).toHaveValue('min');
    await user.clear(input);
    await user.type(input, '4');
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));
    const patch = calls.find(call => call.method === 'PATCH');
    const payload = patch?.body as { expectedVersion: number; updates: Array<{ key: string; value: unknown }> };
    expect(payload.updates).toEqual([{ key: 'GATEWAY_AFK_MIN_MS', value: 240000 }]);
  });

  it('edits a boolean with a switch and an enum with a select', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderSettings();
    const toggle = await screen.findByRole('switch', { name: 'Precargar solo chats 1 a 1' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    const select = screen.getByLabelText('Fuente de la precarga');
    expect(select).toHaveValue('baileys');
    await user.selectOptions(select, 'brain');
    expect(select).toHaveValue('brain');

    await user.click(screen.getByRole('button', { name: /Guardar 2 cambio/ }));
    const patch = calls.find(call => call.method === 'PATCH');
    const payload = patch?.body as { updates: Array<{ key: string; value: unknown }> };
    expect(payload.updates).toEqual(expect.arrayContaining([
      { key: 'GATEWAY_PRELOAD_ONLY_DIRECT', value: true },
      { key: 'GATEWAY_PRELOAD_SOURCE', value: 'brain' }
    ]));
  });

  it('allows clearing a numeric input without writing 0 to the draft', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK') as HTMLInputElement;
    await user.clear(input);
    expect(input.value).toBe('');
    expect(screen.getByRole('button', { name: /Guardar 0 cambio/ })).toBeDisabled();
    fireEvent.blur(input);
    expect(input.value).toBe('5');
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);
  });

  it('does not save the previous value when a numeric input is cleared after editing', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '50');
    await user.clear(input);
    expect(input.value).toBe('');
    fireEvent.blur(input);
    expect(input.value).toBe('5');
    expect(screen.getByRole('button', { name: /Guardar 0 cambio/ })).toBeDisabled();
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);
  });

  it('keeps the draft after a version conflict and reapplies it', async () => {
    const user = userEvent.setup();
    const { calls } = installApi({ conflictOnce: true });
    renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '50');
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));

    expect(await screen.findByText(/La configuración cambió mientras guardabas/)).toBeInTheDocument();
    expect(input.value).toBe('50');
    expect(screen.getByRole('button', { name: /Guardar 1 cambio/ })).toBeDisabled();
    await waitFor(() => expect(calls.filter(call => call.path === '/api/v1/config' && call.method === 'GET').length).toBeGreaterThan(1));

    const reapply = screen.getByRole('button', { name: /Reaplicar mis cambios/ });
    await waitFor(() => expect(reapply).toBeEnabled());
    await user.click(reapply);
    await waitFor(() => expect(calls.filter(call => call.method === 'PATCH').length).toBe(2));

    const patches = calls.filter(call => call.method === 'PATCH');
    const payload = patches[1].body as { expectedVersion: number; updates: Array<{ key: string; value: unknown }> };
    expect(payload.expectedVersion).toBe(5);
    expect(payload.updates).toEqual([{ key: 'GATEWAY_AFK_PROB', value: 0.5 }]);
    expect(await screen.findByText(/Se guardaron 1 ajuste/)).toBeInTheDocument();
  });

  it('keeps the draft when a manual refresh finds a new version', async () => {
    const user = userEvent.setup();
    installApi({ refreshVersion: 5 });
    renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '50');
    await user.click(screen.getByRole('button', { name: /Actualizar/ }));

    expect(await screen.findByText(/Hay una versión nueva de la configuración/)).toBeInTheDocument();
    expect(input.value).toBe('50');
    expect(screen.getByText('Configuración efectiva — versión 5')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Descartar y recargar/ }));
    expect(input.value).toBe('5');
    expect(screen.getByRole('button', { name: /Guardar 0 cambio/ })).toBeDisabled();
  });

  it('combines unsaved changes with a preset only after confirmation', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '50');

    await user.click(screen.getByRole('button', { name: /Ágil/ }));
    expect(await screen.findByRole('dialog', { name: 'Preset Ágil' })).toBeInTheDocument();
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);
    expect(input.value).toBe('50');
    expect(screen.getByRole('radio', { name: /Combinar/ })).toBeChecked();

    await user.click(screen.getByRole('button', { name: /Combinar y aplicar/ }));
    const payload = calls.find(call => call.method === 'PATCH')?.body as {
      expectedVersion: number; updates: Array<{ key: string; value: unknown }>;
    };
    expect(payload.expectedVersion).toBe(4);
    expect(payload.updates).toEqual(expect.arrayContaining([
      { key: 'GATEWAY_AFK_PROB', value: 0.5 },
      { key: 'GATEWAY_BUBBLE_MAX_CHARS', value: 320 }
    ]));
  });

  it('does not discard unsaved changes when applying a preset is cancelled', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '50');

    await user.click(screen.getByRole('button', { name: /Ágil/ }));
    expect(await screen.findByRole('dialog', { name: 'Preset Ágil' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);
    expect(input.value).toBe('50');
    expect(screen.getByRole('button', { name: /Guardar 1 cambio/ })).toBeEnabled();
  });

  it('guards navigation while there are unsaved changes', async () => {
    const user = userEvent.setup();
    installApi();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '50');

    await user.click(screen.getByRole('link', { name: 'Bandeja' }));
    expect(confirm).toHaveBeenCalledWith('Hay cambios sin guardar. ¿Descartar el borrador y salir?');
    expect(screen.getByRole('heading', { name: 'Ajustes' })).toBeInTheDocument();
  });

  it('warns beforeunload while there are unsaved changes', async () => {
    const user = userEvent.setup();
    installApi();
    renderSettings();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK');
    await user.clear(input);
    await user.type(input, '50');

    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('reports values shadowed by process.env before applying a preset', async () => {
    const user = userEvent.setup();
    installApi({ envShadow: true });
    renderSettings();
    await screen.findByText('Configuración efectiva — versión 4');
    await user.click(screen.getByRole('button', { name: /Natural/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Preset Natural' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText('Anulados por entorno (1)')).toBeInTheDocument();
    expect(within(dialog).getByText('GATEWAY_BUSY_PROB')).toBeInTheDocument();
    expect(screen.queryByText(/Sin efecto por entorno:/)).not.toBeInTheDocument();
  });

  it('searches by label, key or description and clears the search', async () => {
    const user = userEvent.setup();
    installApi();
    renderSettings();
    await screen.findByLabelText('Probabilidad de pausa AFK');
    const search = screen.getByRole('searchbox', { name: 'Buscar ajustes' });

    await user.type(search, 'pausa afk minima');
    expect(screen.getByLabelText('Pausa AFK mínima')).toBeInTheDocument();
    expect(screen.queryByLabelText('Tamaño máximo de cada globo')).not.toBeInTheDocument();
    expect(screen.getByText('1 de 10')).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'GATEWAY_BUBBLE_MAX_CHARS');
    expect(screen.getByLabelText('Tamaño máximo de cada globo')).toBeInTheDocument();
    expect(screen.queryByLabelText('Probabilidad de pausa AFK')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Limpiar búsqueda' }));
    expect(screen.getByLabelText('Probabilidad de pausa AFK')).toBeInTheDocument();
  });

  it('filters read-only and env-shadowed values and shows human formatting', async () => {
    const user = userEvent.setup();
    installApi();
    renderSettings();
    await screen.findByLabelText('Probabilidad de pausa AFK');

    await user.click(screen.getByRole('button', { name: 'Solo lectura' }));
    expect(screen.getByText('GATEWAY_BUSY_PROB')).toBeInTheDocument();
    expect(screen.getByText('El entorno anula este valor (semilla de arranque). Para cambiarlo, quita o ajusta la variable en el entorno del despliegue, guarda aquí el valor deseado y reinicia el Gateway.')).toBeInTheDocument();
    expect(screen.queryByText('STT_TIMEOUT_MS')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Probabilidad de pausa AFK')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Anulados' }));
    expect(screen.getByText('GATEWAY_BUSY_PROB')).toBeInTheDocument();
    expect(screen.getByText('10 %')).toBeInTheDocument();
    expect(screen.queryByLabelText('Probabilidad de pausa AFK')).not.toBeInTheDocument();
  });

  it('avisa de ajustes pendientes de reinicio y ofrece reiniciar el Gateway', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { calls } = installApi({ extraItems: [{ key: 'STT_TIMEOUT_MS', pendingRestart: true }] });
    renderSettings();

    expect(await screen.findByText('Cambios guardados que aún no aplican')).toBeInTheDocument();
    expect(screen.getAllByText(/Timeout de transcripción/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Pendiente de reinicio').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /Reiniciar Gateway/ }));
    expect(await screen.findByText(/Reinicio del Gateway lanzado/)).toBeInTheDocument();
    expect(calls.some(call => call.method === 'POST' && call.path === '/api/restart')).toBe(true);
  });

  it('explains that live overrides are durable and copies a tuning fragment', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    installApi();
    renderSettings();
    expect(await screen.findByText(/Los overrides se guardan en el Gateway/)).toBeInTheDocument();
    const input = await screen.findByLabelText('Probabilidad de pausa AFK');
    await user.clear(input);
    await user.type(input, '50');
    await user.click(screen.getByRole('button', { name: /Copiar para \.env\.tuning/ }));
    expect(writeText).toHaveBeenCalledWith('GATEWAY_AFK_PROB=0.5');
    expect(await screen.findByRole('button', { name: 'Fragmento copiado' })).toBeInTheDocument();
  });
});
