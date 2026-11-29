import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App, { createAppQueryClient } from '../../app/App';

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
    item('GATEWAY_AFK_PROB', 0.03),
    item('GATEWAY_BUSY_PROB', 0.1, 'env'),
    item('GATEWAY_NORMAL_SHORT_MIN_MS', 5000),
    item('GATEWAY_BUBBLE_MAX_CHARS', 220),
    item('GATEWAY_PRESENCE_MAX_AGE_MS', 900000),
    item('STT_TIMEOUT_MS', 60000, 'tuning', true)
  ]
};

function jsonResponse(value: unknown, statusCode = 200) {
  return new Response(JSON.stringify(value), { status: statusCode, headers: { 'content-type': 'application/json' } });
}

function installApi(options: {
  canManage?: boolean;
  patchStatus?: number;
  patchError?: string;
  envShadow?: boolean;
} = {}) {
  const calls: Array<{ path: string; method: string; body: unknown }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://panel.local');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) as unknown : null;
    calls.push({ path: url.pathname, method, body });
    if (url.pathname === '/api/v1/session') {
      return jsonResponse(options.canManage === false
        ? { ...session, actor: { ...session.actor, capabilities: ['conversations:read'] } }
        : session);
    }
    if (url.pathname === '/api/v1/config' && method === 'GET') return jsonResponse(config);
    if (url.pathname === '/api/v1/config' && method === 'PATCH') {
      if (options.patchStatus && options.patchStatus !== 200) {
        return jsonResponse({ error: { code: options.patchError ?? 'VALIDATION_ERROR', message: 'Rechazado', requestId: 'req-1' } }, options.patchStatus);
      }
      return jsonResponse({
        ...config,
        configVersion: 5,
        ...(options.envShadow ? { envOverrides: [{ key: 'GATEWAY_BUSY_PROB', value: 0.1, source: 'env' }] } : {})
      });
    }
    if (url.pathname === '/api/v1/config/audit') return jsonResponse({ items: [] });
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
  window.history.replaceState({}, '', '/inbox/');
});

describe('configuración en vivo (U4b)', () => {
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
    expect(await screen.findByText(/Se guardaron/)).toBeInTheDocument();
  });

  it('saves a manual value with expectedVersion', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderSettings();
    const input = await screen.findByLabelText('GATEWAY_AFK_PROB');
    await user.clear(input);
    await user.type(input, '0.5');
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));
    const patch = calls.find(call => call.method === 'PATCH');
    const payload = patch?.body as { expectedVersion: number; updates: Array<{ key: string; value: unknown }> };
    expect(payload.expectedVersion).toBe(4);
    expect(payload.updates).toEqual([{ key: 'GATEWAY_AFK_PROB', value: 0.5 }]);
  });

  it('allows clearing a numeric input without writing 0 to the draft', async () => {
    const user = userEvent.setup();
    const { calls } = installApi();
    renderSettings();
    const input = await screen.findByLabelText('GATEWAY_AFK_PROB') as HTMLInputElement;
    await user.clear(input);
    expect(input.value).toBe('');
    expect(screen.getByRole('button', { name: /Guardar 0 cambio/ })).toBeDisabled();
    fireEvent.blur(input);
    expect(input.value).toBe('0.03');
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);
  });

  it('shows a conflict without keeping a stale draft', async () => {
    const user = userEvent.setup();
    const { calls } = installApi({ patchStatus: 409, patchError: 'VERSION_CONFLICT' });
    renderSettings();
    const input = await screen.findByLabelText('GATEWAY_AFK_PROB');
    await user.clear(input);
    await user.type(input, '0.5');
    await user.click(screen.getByRole('button', { name: /Guardar 1 cambio/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Otro cambio actualizó/);
    await waitFor(() => expect(calls.filter(call => call.path === '/api/v1/config' && call.method === 'GET').length).toBeGreaterThan(1));
    expect(screen.getByRole('button', { name: /Guardar 0 cambio/ })).toBeDisabled();
  });

  it('reports values shadowed by process.env', async () => {
    const user = userEvent.setup();
    installApi({ envShadow: true });
    renderSettings();
    await screen.findByText('Configuración efectiva — versión 4');
    await user.click(screen.getByRole('button', { name: /Natural/ }));
    expect(await screen.findByText(/Sin efecto por entorno: GATEWAY_BUSY_PROB/)).toBeInTheDocument();
  });
});
