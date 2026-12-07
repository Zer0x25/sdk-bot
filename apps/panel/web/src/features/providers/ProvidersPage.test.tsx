import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App, { createAppQueryClient } from '../../app/App';
import type { AiProvider } from './api';

const session = {
  actor: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Operador', capabilities: ['admin:write'] },
  policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
  snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
};
const provider = (id: string, name: string, kind: AiProvider['kind'] = 'openai_compatible', modelIds = ['model-a']): AiProvider => ({
  id, kind, name, baseUrl: kind === 'openai_compatible' ? 'https://example.invalid/v1' : null,
  auth: 'bearer', enabled: true, source: 'runtime', secretConfigured: true, secretSource: 'runtime',
  modelIds, timeoutMs: 25_000, allowPrivateNetwork: false,
  models: modelIds.map(modelId => ({ modelId, state: 'configured', lastTest: null, code: null })),
});
const config = {
  schemaVersion: 1, configVersion: 3, source: 'runtime', deadlineMs: 85_000,
  providers: [provider('custom-1', 'Custom', 'openai_compatible', ['model-a', 'model-b']), provider('gemini', 'Gemini', 'gemini')],
  cascade: [{ providerId: 'gemini', modelId: 'model-a' }, { providerId: 'custom-1', modelId: 'model-a' }],
};

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function installApi(options: {
  canManage?: boolean; conflict?: boolean; providerInUse?: boolean;
  cascade?: typeof config.cascade; configOverride?: typeof config; testResult?: unknown;
  routingConflict?: boolean; auditItems?: unknown[];
} = {}) {
  const calls: Array<{ path: string; method: string; body: unknown }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://panel.local');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) as unknown : null;
    calls.push({ path: `${url.pathname}${url.search}`, method, body });
    if (url.pathname === '/api/v1/session') {
      return jsonResponse(options.canManage === false
        ? { ...session, actor: { ...session.actor, capabilities: [] } } : session);
    }
    if (url.pathname === '/api/v1/ai/config') {
      const base = options.configOverride ?? config;
      return jsonResponse({ ...base, cascade: options.cascade ?? base.cascade });
    }
    if (url.pathname === '/api/v1/ai/providers' && method === 'POST') {
      if (options.conflict) return jsonResponse({ error: { code: 'VERSION_CONFLICT', message: 'x', requestId: 'r' } }, 409);
      return jsonResponse({ ...config, configVersion: 4 });
    }
    if (url.pathname === '/api/v1/ai/provider-test') {
      return jsonResponse(options.testResult ?? { ok: false, code: 'DISCOVERY_UNAVAILABLE', models: [] });
    }
    if (url.pathname === '/api/v1/ai/audit') return jsonResponse({ items: options.auditItems ?? [] });
    if (url.pathname === '/api/v1/ai/audio-capabilities') {
      return jsonResponse({ items: [{ providerId: 'gemini', modelId: 'model-a', status: 'verified',
        checkedAt: new Date().toISOString(), code: null }] });
    }
    if (url.pathname.endsWith('/audio-probe')) {
      const modelId = (body as { modelId?: string })?.modelId ?? '';
      return jsonResponse({ providerId: 'gemini', modelId, status: 'verified', checkedAt: new Date().toISOString(), code: null });
    }
    if (url.pathname.includes('/models')) {
      const offset = Number(url.searchParams.get('offset') ?? 0);
      return jsonResponse({ items: [`model-${offset}`], total: 80, offset, nextOffset: offset + 1 < 80 ? offset + 1 : null,
        cachedAt: new Date().toISOString(), cached: false, available: true });
    }
    if (method === 'DELETE' && url.pathname.includes('/providers/')) {
      if (options.providerInUse) {
        return jsonResponse({ error: { code: 'PROVIDER_IN_USE', message: 'x', requestId: 'r' } }, 409);
      }
      return jsonResponse({ ...config, cascade: [], configVersion: 4 });
    }
    if (url.pathname === '/api/v1/ai/routing') {
      if (options.routingConflict) {
        return jsonResponse({ error: { code: 'VERSION_CONFLICT', message: 'x', requestId: 'r' } }, 409);
      }
      return jsonResponse({ ...config, configVersion: 4 });
    }
    return jsonResponse({ error: { code: 'NOT_FOUND', message: 'x', requestId: 'r' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls };
}

function renderAt(path: string) {
  window.history.replaceState({}, '', `/inbox${path}`);
  return render(<App queryClient={createAppQueryClient()} />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/inbox/');
});

describe('proveedores y cascada IA', () => {
  it('keeps the provider secret write-only and clears it after saving', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderAt('/assistant/providers');
    await screen.findByText('Custom');

    const name = screen.getByLabelText('Nombre') as HTMLInputElement;
    await user.clear(name);
    await user.type(name, 'Nuevo proveedor');
    const models = screen.getByLabelText('Modelos (separados por coma)') as HTMLInputElement;
    await user.clear(models);
    await user.type(models, 'model-b');
    const secret = screen.getByLabelText('Clave (solo escritura)') as HTMLInputElement;
    await user.type(secret, 'clave-solo-escritura');
    await user.click(screen.getByRole('button', { name: /Guardar/ }));

    await waitFor(() => expect(calls.some(call => call.method === 'POST' && call.path === '/api/v1/ai/providers')).toBe(true));
    const saved = calls.find(call => call.method === 'POST' && call.path === '/api/v1/ai/providers');
    expect(JSON.stringify(saved?.body)).toContain('clave-solo-escritura');
    expect(await screen.findByText(/Proveedor guardado/)).toBeInTheDocument();
    await waitFor(() => expect((screen.getByLabelText('Clave (solo escritura)') as HTMLInputElement).value).toBe(''));
    expect(calls.filter(call => call.method === 'GET' && call.path === '/api/v1/ai/config')
      .every(call => !JSON.stringify(call.body ?? '').includes('clave-solo-escritura'))).toBe(true);
  });

  it('tests a draft without persisting it', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderAt('/assistant/providers');
    await screen.findByText('Custom');
    await user.click(screen.getByRole('button', { name: /Buscar modelos/ }));
    await waitFor(() => expect(calls.some(call => call.path === '/api/v1/ai/provider-test')).toBe(true));
    expect(calls.some(call => call.method === 'POST' && call.path === '/api/v1/ai/providers')).toBe(false);
    expect(await screen.findByRole('status')).toHaveTextContent(/DISCOVERY_UNAVAILABLE/);
  });

  it('reorders the cascade with buttons and saves with expectedVersion', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderAt('/assistant/routing');
    await screen.findByRole('button', { name: /Bajar gemini/ });
    expect(screen.queryByRole('button', { name: /Restaurar importación legacy/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Bajar gemini/ }));
    expect(screen.getByText('Cambios pendientes de guardar.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Guardar cascada/ }));
    await waitFor(() => {
      const call = calls.find(item => item.method === 'PUT' && item.path === '/api/v1/ai/routing');
      expect(call?.body).toEqual({
        expectedVersion: 3,
        cascade: [{ providerId: 'custom-1', modelId: 'model-a' }, { providerId: 'gemini', modelId: 'model-a' }],
      });
    });
  });

  it('paginates discovered models with the real nextOffset', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderAt('/assistant/providers');
    const custom = await screen.findByText('Custom');
    const card = custom.closest('article');
    expect(card).not.toBeNull();
    await user.click(within(card!).getByRole('button', { name: 'Ver modelos' }));
    expect(await screen.findByText(/desde 0/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Siguiente página' }));
    await waitFor(() => expect(calls.some(call => call.path.includes('/models?') && call.path.includes('offset=1'))).toBe(true));
    expect(screen.getByText(/desde 1/)).toBeInTheDocument();
  });

  it('asks for confirmation before deleting a provider', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { calls } = installApi({ cascade: [{ providerId: 'gemini', modelId: 'model-a' }] });
    renderAt('/assistant/providers');
    await screen.findByText('Custom');
    await user.click(screen.getByRole('button', { name: 'Eliminar Custom' }));
    await waitFor(() => expect(calls.some(call => call.method === 'DELETE' && call.path.includes('/providers/custom-1'))).toBe(true));
    expect(confirm).toHaveBeenCalled();
  });

  it('blocks deleting any provider referenced by the cascade and links through the draft guard', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { calls } = installApi();
    renderAt('/assistant/providers');
    const providerCard = (await screen.findByText('Custom')).closest('article');
    expect(providerCard).not.toBeNull();

    await user.selectOptions(screen.getByLabelText('Modelo para activar de Custom'), 'model-b');
    expect(within(providerCard!).getByText('Fuera de la cascada')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Eliminar Custom' }));

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('Primero retira todas sus filas (modelo principal y reservas), guarda la cascada y vuelve a eliminarlo.');
    expect(notice).toHaveFocus();
    expect(within(notice).getByRole('link', { name: 'Abrir cascada' })).toHaveAttribute('href', '/inbox/assistant/routing');
    expect(calls.some(call => call.method === 'DELETE' && call.path.includes('/providers/custom-1'))).toBe(false);
    expect(confirm).not.toHaveBeenCalled();

    await user.click(within(providerCard!).getByRole('button', { name: 'Editar' }));
    const name = screen.getByLabelText('Nombre') as HTMLInputElement;
    await user.clear(name);
    await user.type(name, 'Custom editado');
    await user.click(within(notice).getByRole('link', { name: 'Abrir cascada' }));
    expect(confirm).toHaveBeenCalledWith('Hay cambios sin guardar en el proveedor. ¿Descartarlos?');
    expect(await screen.findByRole('heading', { name: 'Proveedores de IA' })).toBeInTheDocument();

    confirm.mockReturnValue(true);
    await user.click(screen.getByRole('link', { name: 'Abrir cascada' }));
    expect(await screen.findByRole('heading', { name: 'Cascada de proveedores' })).toBeInTheDocument();
  });

  it('shows the same cascade guidance when the backend reports a concurrent PROVIDER_IN_USE', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { calls } = installApi({ providerInUse: true, cascade: [] });
    renderAt('/assistant/providers');
    await screen.findByText('Custom');
    await user.click(screen.getByRole('button', { name: 'Eliminar Custom' }));

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('Primero retira todas sus filas (modelo principal y reservas), guarda la cascada y vuelve a eliminarlo.');
    expect(within(notice).getByRole('link', { name: 'Abrir cascada' })).toHaveAttribute('href', '/inbox/assistant/routing');
    expect(calls.some(call => call.method === 'DELETE' && call.path.includes('/providers/custom-1'))).toBe(true);
  });

  it('runs a synthetic generation test and clears the secret afterwards', async () => {
    const user = userEvent.setup();
    installApi();
    renderAt('/assistant/providers');
    await screen.findByText('Custom');
    await user.type(screen.getByLabelText('Clave (solo escritura)'), 'clave-temporal');
    await user.click(screen.getByRole('button', { name: /Probar generación sintética/ }));
    expect(await screen.findByText(/Generación sin éxito/)).toBeInTheDocument();
    expect((screen.getByLabelText('Clave (solo escritura)') as HTMLInputElement).value).toBe('');
  });

  it('reorders the cascade by dragging and drops without losing the change', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderAt('/assistant/routing');
    const items = await screen.findAllByRole('listitem');
    expect(items.length).toBe(2);
    fireEvent.dragStart(items[0]);
    fireEvent.dragOver(items[1]);
    fireEvent.drop(items[1]);
    await user.click(screen.getByRole('button', { name: /Guardar cascada/ }));
    await waitFor(() => {
      const call = calls.find(item => item.method === 'PUT' && item.path === '/api/v1/ai/routing');
      expect(call?.body).toEqual({
        expectedVersion: 3,
        cascade: [{ providerId: 'custom-1', modelId: 'model-a' }, { providerId: 'gemini', modelId: 'model-a' }],
      });
    });
  });

  it('keeps the provider kind fixed while editing and warns about unsaved drafts', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    installApi();
    renderAt('/assistant/providers');
    await screen.findByText('Custom');
    await user.click(screen.getAllByRole('button', { name: 'Editar' })[0]);
    expect(screen.getByLabelText('Tipo')).toBeDisabled();
    await user.type(screen.getByLabelText('Nombre'), 'X');
    await user.click(screen.getAllByRole('button', { name: 'Editar' })[1]);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Descartarlos'));
    expect((screen.getByLabelText('Nombre') as HTMLInputElement).value).not.toBe('Gemini');
    await user.click(screen.getByRole('link', { name: 'Ajustes' }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('cambios sin guardar'));
  });

  it('does not request providers for a read-only session', async () => {
    const { calls } = installApi({ canManage: false });
    renderAt('/assistant/providers');
    expect(await screen.findByText('Se requiere permiso administrativo')).toBeInTheDocument();
    expect(calls.every(call => call.path === '/api/v1/session')).toBe(true);
  });

  it('shows the native-audio badge and probes a model on demand', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderAt('/assistant/providers');
    expect(await screen.findByText('Gemini')).toBeInTheDocument();
    expect(screen.getByText('Audio nativo: verificado')).not.toBeVisible();
    await user.click(screen.getAllByText(/Pruebas de audio por modelo/)[0]);
    expect(await screen.findByText('Audio nativo: verificado')).toBeInTheDocument();
    const probeButtons = screen.getAllByRole('button', { name: 'Probar audio' });
    await user.click(probeButtons[0]);
    await waitFor(() => expect(calls.some(call => call.path.endsWith('/audio-probe'))).toBe(true));
  });

  it('shows distinct saved, tested and failed model badges with bounded codes', async () => {
    const testedAt = new Date().toISOString();
    const override = {
      ...config,
      providers: config.providers.map((item, index) => ({
        ...item,
        models: item.modelIds.map((modelId, modelIndex) => ({
          modelId,
          state: (index === 0 && modelIndex === 0 ? 'tested'
            : index === 0 && modelIndex === 1 ? 'failed' : 'configured') as 'tested' | 'failed' | 'configured',
          lastTest: index === 0 && modelIndex < 2 ? testedAt : null,
          code: index === 0 && modelIndex === 1 ? 'HTTP_401_AUTH_REJECTED' : null,
        })),
      })),
    };
    installApi({ configOverride: override });
    renderAt('/assistant/providers');
    expect(await screen.findAllByText('Probado')).not.toHaveLength(0);
    expect(await screen.findAllByText('Fallido')).not.toHaveLength(0);
    expect(await screen.findAllByText('Guardado')).not.toHaveLength(0);
    expect(screen.getAllByText('HTTP_401_AUTH_REJECTED').length).toBeGreaterThan(0);
  });

  it('keeps the tested badge after a successful generation probe', async () => {
    const user = userEvent.setup();
    installApi({ testResult: { ok: true, code: null, text: 'OK' } });
    renderAt('/assistant/providers');
    await screen.findByText('Custom');
    await user.click(screen.getByRole('button', { name: /Probar generación sintética/ }));
    expect(await screen.findByText(/Generación correcta/)).toBeInTheDocument();
    expect(await screen.findAllByText('Guardado')).not.toHaveLength(0);
  });

  it('blocks disabling a provider that is still referenced by the cascade', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderAt('/assistant/providers');
    const card = (await screen.findByText('Custom')).closest('article');
    expect(card).not.toBeNull();
    expect(within(card!).getByText(/Impacto:/)).toBeInTheDocument();

    await user.click(within(card!).getByRole('button', { name: 'Editar' }));
    await user.click(screen.getByLabelText('Habilitado'));
    await user.click(screen.getByRole('button', { name: /Guardar proveedor/ }));

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('Primero retira todas sus filas (modelo principal y reservas), guarda la cascada y vuelve a eliminarlo.');
    expect(calls.some(call => call.method === 'PATCH' && call.path.includes('/providers/custom-1'))).toBe(false);
  });

  it('adds a valid reserve and saves exactly the confirmed order', async () => {
    const user = userEvent.setup();
    const { calls } = installApi({ cascade: [{ providerId: 'gemini', modelId: 'model-a' }] });
    renderAt('/assistant/routing');
    await screen.findByText('Custom');

    await user.selectOptions(screen.getByLabelText('Agregar reserva'), 'custom-1:model-b');
    await user.click(screen.getByRole('button', { name: 'Agregar' }));
    await user.click(screen.getByRole('button', { name: /Guardar cascada/ }));

    await waitFor(() => {
      const call = calls.find(item => item.method === 'PUT' && item.path === '/api/v1/ai/routing');
      expect(call?.body).toEqual({
        expectedVersion: 3,
        cascade: [{ providerId: 'gemini', modelId: 'model-a' }, { providerId: 'custom-1', modelId: 'model-b' }],
      });
    });
  });

  it('does not offer disabled or keyless providers as reserves', async () => {
    const disabled = { ...provider('gemini', 'Gemini', 'gemini'), enabled: false };
    const keyless = { ...provider('custom-1', 'Custom', 'openai_compatible', ['model-a']), secretConfigured: false };
    installApi({ configOverride: { ...config, providers: [disabled, keyless], cascade: [] } });
    renderAt('/assistant/routing');
    await screen.findByText('Versión 3');

    const select = screen.getByLabelText('Agregar reserva') as HTMLSelectElement;
    expect(select.options).toHaveLength(1);
    expect(select.options[0].value).toBe('');
  });

  it('asks for confirmation before removing the principal', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    installApi();
    renderAt('/assistant/routing');
    await screen.findByRole('button', { name: /Quitar gemini/ });

    await user.click(screen.getByRole('button', { name: /Quitar gemini/ }));

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('será el nuevo principal'));
    expect(screen.getByRole('button', { name: /Guardar cascada/ })).toBeDisabled();
  });

  it('requires choosing a replacement when the cascade is full and keeps the rest', async () => {
    const user = userEvent.setup();
    const models = Array.from({ length: 11 }, (_, index) => `m${index}`);
    const full = {
      ...config,
      providers: [provider('custom-1', 'Custom', 'openai_compatible', models)],
      cascade: models.slice(0, 10).map(modelId => ({ providerId: 'custom-1', modelId })),
    };
    const { calls } = installApi({ configOverride: full });
    renderAt('/assistant/routing');
    await screen.findByRole('option', { name: /Custom · m10/ });

    await user.selectOptions(screen.getByLabelText('Agregar reserva'), 'custom-1:m10');
    await user.click(screen.getByRole('button', { name: 'Agregar' }));
    expect(await screen.findByRole('heading', { name: /Cascada llena/ })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Reserva que vas a reemplazar'), '1');
    await user.click(screen.getByRole('button', { name: 'Confirmar reemplazo' }));
    await user.click(screen.getByRole('button', { name: /Guardar cascada/ }));

    await waitFor(() => {
      const call = calls.find(item => item.method === 'PUT' && item.path === '/api/v1/ai/routing');
      expect(call?.body).toEqual({
        expectedVersion: 3,
        cascade: [
          { providerId: 'custom-1', modelId: 'm0' },
          { providerId: 'custom-1', modelId: 'm10' },
          ...models.slice(2, 10).map(modelId => ({ providerId: 'custom-1', modelId })),
        ],
      });
    });
  });

  it('asks to reload after a routing version conflict', async () => {
    const user = userEvent.setup();
    installApi({ routingConflict: true });
    renderAt('/assistant/routing');
    await screen.findByRole('button', { name: /Bajar gemini/ });

    await user.click(screen.getByRole('button', { name: /Bajar gemini/ }));
    await user.click(screen.getByRole('button', { name: /Guardar cascada/ }));

    expect(await screen.findByText(/La configuración cambió mientras editabas/)).toBeInTheDocument();
  });

  it('changes a cascade step model and saves the new model', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderAt('/assistant/routing');
    await screen.findByRole('button', { name: /Bajar gemini/ });

    const modelSelects = screen.getAllByLabelText('Modelo') as HTMLSelectElement[];
    // El paso 2 es custom-1 con model-a; se cambia a model-b.
    await user.selectOptions(modelSelects[1], 'model-b');
    await user.click(screen.getByRole('button', { name: /Guardar cascada/ }));

    await waitFor(() => {
      const call = calls.find(item => item.method === 'PUT' && item.path === '/api/v1/ai/routing');
      expect(call?.body).toEqual({
        expectedVersion: 3,
        cascade: [{ providerId: 'gemini', modelId: 'model-a' }, { providerId: 'custom-1', modelId: 'model-b' }],
      });
    });
  });

  it('shows operational audit with actor, fields and version', async () => {
    const user = userEvent.setup();
    const { calls } = installApi({ auditItems: [{
      actor: 'admin-1', action: 'routing.update', providerId: null, fields: ['cascade'],
      version: 4, requestId: 'req-1', timestamp: new Date().toISOString(),
    }] });
    renderAt('/assistant/routing');
    await screen.findByRole('button', { name: /Bajar gemini/ });
    expect(calls.some(call => call.path === '/api/v1/ai/audit')).toBe(false);

    await user.click(screen.getByText('Ver últimos cambios'));
    expect(await screen.findByText('admin-1')).toBeInTheDocument();
    expect(screen.getByText('cascade')).toBeInTheDocument();
    expect(screen.getByText(/v4/)).toBeInTheDocument();
    expect(screen.getByText('1 registro')).toBeInTheDocument();
  });

  it('keeps the routing navigation label consistent when active and inactive', async () => {
    const user = userEvent.setup();
    installApi();
    renderAt('/assistant');

    await user.click(await screen.findByRole('link', { name: 'Modelo y Fallback 2' }));
    expect(await screen.findByRole('heading', { name: 'Cascada de proveedores' })).toBeInTheDocument();
    expect(screen.getByText('Modelo y Fallback 2').closest('span')).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('link', { name: 'Proveedores' }));
    expect(await screen.findByRole('heading', { name: 'Proveedores de IA' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Modelo y Fallback 2' })).toBeInTheDocument();
  });

  it('surfaces audit loading failures instead of showing an empty audit', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://panel.local');
      if (url.pathname === '/api/v1/session') return jsonResponse(session);
      if (url.pathname === '/api/v1/ai/config') return jsonResponse(config);
      if (url.pathname === '/api/v1/ai/audio-capabilities') return jsonResponse({ items: [] });
      if (url.pathname === '/api/v1/ai/audit') {
        return jsonResponse({ error: { code: 'UNAVAILABLE', message: 'x', requestId: 'r' } }, 503);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'x', requestId: 'r' } }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderAt('/assistant/routing');

    await screen.findByRole('button', { name: /Bajar gemini/ });
    await user.click(screen.getByText('Ver últimos cambios'));

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo completar la operación de IA.');
    expect(screen.queryByText('Todavía no hay cambios registrados.')).not.toBeInTheDocument();
  });
});
