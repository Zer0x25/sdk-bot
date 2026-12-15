import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App, { createAppQueryClient } from '../../app/App';

const actorId = '11111111-1111-4111-8111-111111111111';
const snapshot = { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' };
const status = {
  status: 'ok', uptime_seconds: 9300, pid: 42, node: 'v24.21.0',
  channels: {
    whatsapp: { connection: 'open', reconnectAttempt: 1 },
    telegram: { connection: 'close', reconnectAttempt: 0 }
  },
  bot: { profile: 'default', globalMode: 'ignored_all', paused: false },
  database: { contacts: 12, globalMode: 'ignored_all' },
  counters: { sentMessages: 8 },
  brain: {
    aiCalls: 4, lastErrorMsg: null,
    health: { state: 'Stopped', reachable: false, lastError: null, health: { providers: { primary: 'Groq (llama-3.1)' } } }
  },
  runtimeStats: { receivedMessages: 17 },
  queue: { pending: 1, max: 200 },
  broadcast: { pending: 0 },
  memory: { rss: 50_000_000, heapUsed: 20_000_000, heapTotal: 35_000_000 }
};

function jsonResponse(value: unknown, statusCode = 200) {
  return new Response(JSON.stringify(value), { status: statusCode, headers: { 'content-type': 'application/json' } });
}

function installSystemApi(options: { canManage?: boolean; commandOk?: boolean; recovery?: boolean; status?: Record<string, unknown> } = {}) {
  const calls: Array<{ path: string; method: string; body: unknown }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://panel.local');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) as unknown : null;
    calls.push({ path: `${url.pathname}${url.search}`, method, body });
    if (url.pathname === '/api/v1/session') return jsonResponse({
      actor: {
        id: actorId, displayName: 'Operador',
        capabilities: options.canManage ? ['conversations:read', 'admin:write'] : ['conversations:read']
      },
      policy: { globalMode: 'ignored_all', globalPaused: options.recovery === true, policyVersion: '1' },
      snapshot: options.recovery ? { ...snapshot, seq: '0' } : snapshot,
      ...(options.recovery ? { recovery: { status: 'recovery', ready: false, code: 'RESET_RECOVERY_REQUIRED',
        phase: 'purging', resetId: 'recovery-fixture', purged: null } } : {})
    });
    if (url.pathname === '/api/status') return jsonResponse(options.status ?? status);
    if (url.pathname === '/api/profiles') return jsonResponse({
      profiles: [
        { key: 'default', nombre: 'Asistente', descripcion: '' },
        { key: 'lucia', nombre: 'Lucía', descripcion: '' }
      ]
    });
    if (url.pathname === '/api/commands') return jsonResponse({ commands: [
      { key: 'estado', category: 'system', categoryLabel: 'Sistema', description: 'Resumen del bot, listas y menú', usage: '/estado', aliases: ['/estado', '/e'], examples: [], destructive: false, surfaces: ['whatsapp', 'telegram', 'panel'] },
      { key: 'pausar', category: 'system', categoryLabel: 'Sistema', description: 'Pausar la IA para todos los chats', usage: '/pausar', aliases: ['/pausar', '/pg'], examples: [], destructive: false, surfaces: ['whatsapp', 'telegram', 'panel'] },
      { key: 'reset-clean', category: 'system', categoryLabel: 'Sistema', description: 'Reset limpio de fábrica (destructivo)', usage: '/reset-clean', aliases: ['/reset-clean', '/fclean'], examples: [], destructive: true, surfaces: ['whatsapp', 'telegram', 'panel'] }
    ] });
    if (url.pathname === '/api/command') return jsonResponse({
      ok: options.commandOk !== false,
      replies: [{ type: 'text', text: options.commandOk === false ? 'Comando rechazado' : 'Comando recibido' }]
    });
    if (url.pathname === '/api/brain/start') return jsonResponse({ success: true, message: 'Brain iniciándose.' });
    if (url.pathname === '/api/logs' && method === 'DELETE') return jsonResponse({ success: true, component: url.searchParams.get('component') });
    if (url.pathname === '/api/reset' && method === 'POST') {
      return body && typeof body === 'object' && (body as { clean?: boolean }).clean === true
        ? jsonResponse({ success: true })
        : jsonResponse({ success: true, message: 'Reset solicitado.' });
    }
    if (url.pathname === '/api/restart' && method === 'POST') return jsonResponse({ success: true, message: 'Gateway reiniciándose.' });
    return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onopen: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;

  constructor(readonly url: string) { FakeEventSource.instances.push(this); }
  close() { this.closed = true; }
  open() { this.onopen?.(); }
  sendLine(line: string) { this.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ component: 'gateway', line }) })); }
}

function renderSystem() {
  window.history.replaceState({}, '', '/inbox/system');
  return render(<App queryClient={createAppQueryClient()} />);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  FakeEventSource.instances = [];
  window.history.replaceState({}, '', '/inbox/');
});

describe('system operations', () => {
  it('shows recovery on a normal deep link and only refreshes diagnostics by keyboard on request', async () => {
    const user = userEvent.setup();
    const { calls } = installSystemApi({ canManage: true, recovery: true });
    vi.stubGlobal('EventSource', FakeEventSource);
    window.history.replaceState({}, '', '/inbox/channels');
    render(<App queryClient={createAppQueryClient()} />);

    expect(await screen.findByRole('heading', { name: 'Gateway en recuperación' })).toBeVisible();
    expect(screen.getByText('purging')).toBeVisible();
    expect(screen.getByText('recovery-fixture')).toBeVisible();
    expect(screen.getByText('Sin confirmar')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Canales' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reiniciar gateway' })).not.toBeInTheDocument();
    expect(FakeEventSource.instances).toHaveLength(0);
    expect(calls.map(call => call.path)).toEqual(['/api/v1/session']);

    const refresh = screen.getByRole('button', { name: 'Actualizar diagnóstico' });
    for (let index = 0; index < 12 && document.activeElement !== refresh; index++) await user.tab();
    expect(refresh).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(calls.map(call => call.path)).toEqual(['/api/v1/session', '/api/v1/session']));
  });

  it('does not request diagnostics, logs, or legacy controls for a read-only session', async () => {
    const { calls } = installSystemApi();
    vi.stubGlobal('EventSource', FakeEventSource);
    renderSystem();

    expect(await screen.findByRole('heading', { name: 'Sistema' })).toBeInTheDocument();
    expect(await screen.findByText('Se requiere permiso administrativo')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ejecutar' })).not.toBeInTheDocument();
    expect(calls.every(call => call.path === '/api/v1/session')).toBe(true);
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('renders bounded diagnostics and lets an admin start a stopped brain', async () => {
    const user = userEvent.setup();
    const { calls } = installSystemApi({ canManage: true });
    renderSystem();

    expect(await screen.findByText('Groq')).toBeInTheDocument();
    expect(screen.getByText('llama-3.1')).toBeInTheDocument();
    expect(screen.getByText('WhatsApp').parentElement).toHaveTextContent('open');
    await user.click(screen.getByRole('button', { name: 'Iniciar brain' }));

    expect(await screen.findByText('Brain iniciándose.')).toBeInTheDocument();
    expect(calls.some(call => call.path === '/api/brain/start' && call.method === 'POST')).toBe(true);
  });

  it('renders the remaining dashboard diagnostics in read-only cards', async () => {
    const oldestAt = new Date(Date.now() - 5 * 60_000).toISOString();
    installSystemApi({
      canManage: true,
      status: {
        ...status,
        bot: { ...status.bot, adminLinked: true },
        database: { contacts: 12, globalMode: 'ignored_all', byState: { neutro: 3, permitido: 5, ignorado: 2, handoff: 1 } },
        brain: {
          ...status.brain,
          health: {
            ...status.brain.health,
            state: 'Running', reachable: true,
            health: {
              uptime_seconds: 3661,
              providers: { primary: 'Groq (llama-3.1)' },
              memory: { messages: 120, chats: 7, size_bytes: 2 * 1024 * 1024 }
            }
          }
        },
        queue: { ...status.queue, oldestAt },
        broadcast: { enabled: true, pending: 2, sending: 1, deliveryUnknown: 1, total: 9, dailyLimit: 50 }
      }
    });
    renderSystem();

    const channels = (await screen.findByRole('heading', { name: 'Canales' })).closest('article')!;
    expect(within(channels).getByText('Admin WA').parentElement).toHaveTextContent('Vinculado');

    const brain = screen.getByRole('heading', { name: 'Brain' }).closest('article')!;
    expect(within(brain).getByText('Tiempo activo').parentElement).toHaveTextContent('1 h 1 min');

    const brainMemory = screen.getByRole('heading', { name: 'Memoria del Brain' }).closest('article')!;
    expect(within(brainMemory).getByText('Mensajes').parentElement).toHaveTextContent('120');
    expect(within(brainMemory).getByText('Chats').parentElement).toHaveTextContent('7');
    expect(within(brainMemory).getByText('Base de datos').parentElement).toHaveTextContent('2.0 MB');

    const contacts = screen.getByRole('heading', { name: 'Contactos' }).closest('article')!;
    expect(within(contacts).getByText('Agenda').parentElement).toHaveTextContent('12');
    expect(within(contacts).getByText('Permitidos').parentElement).toHaveTextContent('5');
    expect(within(contacts).getByText('Ignorados').parentElement).toHaveTextContent('2');
    expect(within(contacts).getByText('Handoff').parentElement).toHaveTextContent('1');
    expect(within(contacts).getByText('Neutros').parentElement).toHaveTextContent('3');

    const broadcast = screen.getByRole('heading', { name: 'Broadcast' }).closest('article')!;
    expect(within(broadcast).getByText('Estado').parentElement).toHaveTextContent('Activado');
    expect(within(broadcast).getByText('Pendientes').parentElement).toHaveTextContent('2');
    expect(within(broadcast).getByText('Enviando').parentElement).toHaveTextContent('1');
    expect(within(broadcast).getByText('Entrega incierta').parentElement).toHaveTextContent('1');
    expect(within(broadcast).getByText('Total').parentElement).toHaveTextContent('9');
    expect(within(broadcast).getByText('Límite diario').parentElement).toHaveTextContent('50');

    const queue = screen.getByRole('heading', { name: 'Cola' }).closest('article')!;
    expect(within(queue).getByText('Mensajes').parentElement).toHaveTextContent('1 / 200');
    expect(within(queue).getByText('Más antiguo').parentElement).toHaveTextContent('5 min');
  });

  it('changes the global profile and mode from the bot card selectors', async () => {
    const user = userEvent.setup();
    const { calls } = installSystemApi({ canManage: true });
    renderSystem();

    const botCard = (await screen.findByRole('heading', { name: 'Bot y automatización' })).closest('article')!;
    const profileSelect = within(botCard).getByRole('combobox', { name: 'Perfil global' });
    const modeSelect = within(botCard).getByRole('combobox', { name: 'Modo global' });
    expect(profileSelect).toHaveValue('default');
    expect(modeSelect).toHaveValue('ignored_all');

    await user.selectOptions(profileSelect, 'lucia');
    expect(await screen.findByText('Comando recibido')).toBeInTheDocument();
    expect(calls.filter(call => call.path === '/api/command').map(call => call.body)).toEqual([{ command: '/perfil lucia' }]);

    await user.selectOptions(modeSelect, 'allowed_all');
    await waitFor(() => expect(calls.filter(call => call.path === '/api/command')).toHaveLength(2));
    expect(calls.filter(call => call.path === '/api/command').map(call => call.body)).toEqual([
      { command: '/perfil lucia' },
      { command: '/permitir *' }
    ]);

    const agendaSelect = within(botCard).getByRole('combobox', { name: 'Agenda' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await user.selectOptions(agendaSelect, 'ignored');
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('modo global no cambia'));
    expect(calls.filter(call => call.path === '/api/command')).toHaveLength(2);

    confirm.mockReturnValue(true);
    await user.selectOptions(agendaSelect, 'ignored');
    await waitFor(() => expect(calls.filter(call => call.path === '/api/command')).toHaveLength(3));
    expect(calls.filter(call => call.path === '/api/command').map(call => call.body).at(-1)).toEqual({ command: '/ignorar agenda' });

    await user.selectOptions(agendaSelect, 'allowed');
    await waitFor(() => expect(calls.filter(call => call.path === '/api/command')).toHaveLength(4));
    expect(calls.filter(call => call.path === '/api/command').map(call => call.body).at(-1)).toEqual({ command: '/permitir agenda' });

    await user.selectOptions(agendaSelect, 'neutral');
    await waitFor(() => expect(calls.filter(call => call.path === '/api/command')).toHaveLength(5));
    expect(calls.filter(call => call.path === '/api/command').map(call => call.body).at(-1)).toEqual({ command: '/quitar agenda' });
  });

  it('executes a command once through the admin command handler and renders its result as text', async () => {
    const user = userEvent.setup();
    const { calls } = installSystemApi({ canManage: true });
    renderSystem();

    const command = await screen.findByRole('combobox', { name: 'Comando administrativo' });
    await user.type(command, '/estado');
    await user.click(screen.getByRole('button', { name: 'Ejecutar' }));

    expect(await screen.findByText('Comando recibido')).toBeInTheDocument();
    expect(calls.filter(call => call.path === '/api/command')).toHaveLength(1);
    expect(calls.find(call => call.path === '/api/command')?.body).toEqual({ command: '/estado' });
  });

  it('suggests commands and completes the input with Tab', async () => {
    const user = userEvent.setup();
    installSystemApi({ canManage: true });
    renderSystem();

    const command = await screen.findByRole('combobox', { name: 'Comando administrativo' });
    await user.type(command, '/pau');
    expect(await screen.findByRole('option', { name: /\/pausar/ })).toBeVisible();
    await user.keyboard('{Tab}');
    expect(command).toHaveValue('/pausar');
  });

  it('asks for confirmation before executing a destructive command', async () => {
    const user = userEvent.setup();
    const { calls } = installSystemApi({ canManage: true });
    renderSystem();

    const command = await screen.findByRole('combobox', { name: 'Comando administrativo' });
    await user.type(command, '/reset-clean');
    await user.click(screen.getByRole('button', { name: 'Ejecutar' }));

    expect(await screen.findByText(/es un comando destructivo/)).toBeInTheDocument();
    expect(calls.some(call => call.path === '/api/command')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('Comando recibido')).toBeInTheDocument();
    expect(calls.filter(call => call.path === '/api/command')).toHaveLength(1);
  });

  it('streams bounded logs, filters levels, pauses, resumes, and closes the SSE on unmount', async () => {
    const user = userEvent.setup();
    installSystemApi({ canManage: true });
    vi.stubGlobal('EventSource', FakeEventSource);
    const view = renderSystem();
    expect(await screen.findByRole('heading', { name: 'Logs en vivo' })).toBeInTheDocument();
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const stream = FakeEventSource.instances[0];
    expect(stream.url).toBe('/api/logs?component=gateway&history=100');
    act(() => {
      stream.open();
      stream.sendLine(JSON.stringify({ level: 50, time: Date.now(), cat: 'TEST', msg: 'falló el gateway' }));
      stream.sendLine(JSON.stringify({ level: 30, time: Date.now(), cat: 'TEST', msg: 'inicio normal' }));
    });
    expect(await screen.findByText('falló el gateway')).toBeInTheDocument();
    expect(screen.getByText('inicio normal')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Nivel' }), 'error');
    expect(screen.queryByText('inicio normal')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Pausar' }));
    expect(stream.closed).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Reanudar' }));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    expect(stream.closed).toBe(true);
    view.unmount();
    expect(FakeEventSource.instances[1].closed).toBe(true);
  });

  it('converts Brain UTC timestamps to local time and adds a subtitle only when the local date changes', async () => {
    installSystemApi({ canManage: true });
    vi.stubGlobal('EventSource', FakeEventSource);
    renderSystem();

    await screen.findByRole('heading', { name: 'Logs en vivo' });
    await userEvent.setup().selectOptions(screen.getByRole('combobox', { name: 'Proceso' }), 'brain');
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    const stream = FakeEventSource.instances[1];
    const firstUtc = new Date('2026-06-07T05:30:00.000Z');
    const nextDayUtc = new Date('2026-06-08T05:30:00.000Z');
    act(() => {
      stream.open();
      stream.sendLine('2026-06-07 05:30:00 INFO [brain.ai] primera línea');
      stream.sendLine('2026-06-07 05:31:00 INFO [brain.ai] segunda línea');
      stream.sendLine('continuación sin timestamp');
      stream.sendLine('2026-06-08 05:30:00 INFO [brain.ai] siguiente día');
    });

    expect(await screen.findByText('primera línea')).toBeInTheDocument();
    expect(screen.getByText('primera línea').closest('.system-log-line')?.querySelector('time'))
      .toHaveTextContent(firstUtc.toLocaleTimeString('es-CL', { hour12: false }));
    expect(screen.getByText('siguiente día').closest('.system-log-line')?.querySelector('time'))
      .toHaveTextContent(nextDayUtc.toLocaleTimeString('es-CL', { hour12: false }));
    expect(screen.getByText('continuación sin timestamp').closest('.system-log-line')?.querySelector('time'))
      .toBeEmptyDOMElement();
    expect([...document.querySelectorAll('.system-log-date')].map(heading => heading.textContent)).toEqual([
      firstUtc.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' }),
      nextDayUtc.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' })
    ]);
  });

  it('asks before clearing only the selected active log file', async () => {
    const user = userEvent.setup();
    const { calls } = installSystemApi({ canManage: true });
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderSystem();
    await screen.findByRole('heading', { name: 'Logs en vivo' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Proceso' }), 'brain');
    await user.click(screen.getByRole('button', { name: 'Limpiar archivo activo' }));

    expect(window.confirm).toHaveBeenCalledWith('¿Limpiar el archivo activo de logs de Brain? Los archivos rotados se conservan.');
    expect(await screen.findByText('Archivo activo limpiado; los logs rotados se conservan.')).toBeInTheDocument();
    expect(calls.some(call => call.path === '/api/logs?component=brain' && call.method === 'DELETE')).toBe(true);
  });

  it('requires confirmation before resetting only the WhatsApp session', async () => {
    const user = userEvent.setup();
    const { calls } = installSystemApi({ canManage: true });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderSystem();
    await screen.findByRole('heading', { name: 'Sesión de WhatsApp' });
    await user.click(screen.getByRole('button', { name: 'Resetear sesión' }));
    expect(calls.some(call => call.path === '/api/reset')).toBe(false);
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole('button', { name: 'Resetear sesión' }));

    expect(await screen.findByText('Reset solicitado.')).toBeInTheDocument();
    expect(calls.filter(call => call.path === '/api/reset')).toEqual([
      { path: '/api/reset', method: 'POST', body: { confirm: true } }
    ]);
  });

  it('muestra el reset de fábrica bloqueado sin borrar ni enviar solicitudes', async () => {
    const { calls } = installSystemApi({ canManage: true });
    renderSystem();
    const button = await screen.findByRole('button', { name: 'Reset de fábrica deshabilitado' });
    expect(button).toBeDisabled();
    expect(screen.getByText(/Deshabilitado temporalmente por seguridad\. No se ha borrado ningún dato/)).toBeInTheDocument();
    fireEvent.click(button);
    expect(calls.some(call => call.path === '/api/reset')).toBe(false);
  });

  it('confirms a gateway restart without sending a reset request', async () => {
    const user = userEvent.setup();
    const { calls } = installSystemApi({ canManage: true });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderSystem();
    await screen.findByRole('heading', { name: 'Gateway' });
    await user.click(screen.getByRole('button', { name: 'Reiniciar gateway' }));

    expect(await screen.findByText('Gateway reiniciándose.')).toBeInTheDocument();
    expect(calls.some(call => call.path === '/api/restart' && call.body && (call.body as { confirm?: boolean }).confirm === true)).toBe(true);
    expect(calls.some(call => call.path === '/api/reset')).toBe(false);
  });
});
