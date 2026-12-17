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
  'persona.memory.general.enabled': 'Activar wiki general de la cuenta',
  'persona.memory.curation.enabled': 'Activar curación nocturna de memoria',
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
    item('persona.memory.general.enabled', false),
    item('persona.memory.curation.enabled', false),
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

const guardStats = {
  personaEnabled: true,
  guardEnabled: true,
  guardMode: 'shadow',
  classifierPolicy: 'on_suspicion',
  retentionDays: 90,
  total: 3,
  allow: 1,
  rewritten: 0,
  regenerated: 1,
  fallback: 1,
  handoff: 0,
  blocked: 0,
  falsePositiveReported: 0,
  falsePositiveRate: 0,
  latencyP50Ms: 12,
  latencyP95Ms: 25
};

const guardEvent = {
  id: '22222222-2222-4222-8222-222222222222',
  generationId: 'gen-1',
  profileKey: 'default',
  mode: 'persona',
  verdict: 'regenerated',
  categories: ['ai_self_disclosure'],
  ruleIds: ['AI-001'],
  attempts: 0,
  classifier: 'deterministic',
  classifierFailed: false,
  latencyMs: 12,
  textSha256: 'a'.repeat(64),
  excerpt: 'Soy una IA y estoy para ayudarte…',
  guardMode: 'shadow',
  enforced: false,
  falsePositive: false,
  createdAt: '2026-12-16T12:00:00.000Z'
};

const accountId = '44444444-4444-4444-8444-444444444444';
const wikiAccount = {
  id: accountId, channel: 'whatsapp', displayName: 'WhatsApp · 4444',
  status: 'connected', capabilities: { historySync: true, attachments: true, reply: true, edit: false, deliveryReceipt: false, readReceipt: false }
};
const wikiNow = '2026-12-17T12:00:00.000Z';

function installPersonaApi(options: { canManage?: boolean; patchStatus?: number; patchDetails?: unknown; policyVersion?: number; items?: ReturnType<typeof policyItems> } = {}) {
  const calls: Array<{ path: string; method: string; body: any }> = [];
  let policyVersion = options.policyVersion ?? 1;
  let items = options.items ?? policyItems();
  let events = [{ ...guardEvent }];
  let wikiFacts: any[] = [];
  let proposals: any[] = [{
    proposalId: '55555555-5555-4555-8555-555555555555',
    accountId, category: 'business', key: 'delivery', value: { text: 'Enviamos en 24h' },
    status: 'pending_review', origin: 'owner_content', sourceContactRef: null, sourceExcerpt: '',
    sanitizationClean: true, sanitizationIssues: [], proposedBy: actorId, createdAt: wikiNow,
    reviewedBy: null, reviewedAt: null, reviewNote: null, approvedFactId: null
  }];
  let curationRuns: any[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://panel.local');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) as any : null;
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
    if (url.pathname === '/api/v1/persona/guard/test' && method === 'POST') {
      return jsonResponse({
        verdict: 'regenerated',
        categories: ['ai_self_disclosure'],
        ruleIds: ['AI-001'],
        classifier: 'deterministic',
        classifierFailed: false,
        latencyMs: 11,
        mode: 'persona',
        guardMode: 'shadow',
        enabled: true,
        guardEnabled: true,
        wouldBlock: true
      });
    }
    if (url.pathname === '/api/v1/persona/stats') return jsonResponse(guardStats);
    if (url.pathname === '/api/v1/persona/guard/events' && method === 'GET') {
      return jsonResponse({ items: events, nextCursor: null });
    }
    if (url.pathname.startsWith('/api/v1/persona/guard/events/') && method === 'PATCH') {
      const eventId = url.pathname.split('/').pop();
      events = events.map(entry => entry.id === eventId
        ? { ...entry, falsePositive: body?.falsePositive === true } : entry);
      return jsonResponse(events.find(entry => entry.id === eventId));
    }
    if (url.pathname === '/api/v1/accounts') return jsonResponse({ items: [wikiAccount] });
    if (url.pathname === '/api/v1/persona/wiki/general' && method === 'GET') {
      const active = wikiFacts.filter(fact => fact.status === 'active').length;
      return jsonResponse({
        items: wikiFacts,
        usage: { total: wikiFacts.length, active, historical: wikiFacts.length - active, quota: 200 }
      });
    }
    if (url.pathname === '/api/v1/persona/wiki/general' && method === 'POST') {
      const existing = wikiFacts.find(fact => fact.status === 'active'
        && fact.category === body?.category && fact.key === body?.key);
      if (existing && body?.supersedeFactId !== existing.factId) {
        return jsonResponse({ error: { code: 'WIKI_FACT_ACTIVE_EXISTS', message: 'Activo', requestId: 'req-1' } }, 409);
      }
      if (existing) existing.status = 'superseded';
      const fact = {
        factId: `66666666-6666-4666-8666-${String(wikiFacts.length + 1).padStart(12, '0')}`,
        accountId, category: body?.category, key: body?.key, value: body?.value,
        status: 'active', sourceKind: 'manual', sourceRef: null, createdBy: actorId, updatedBy: actorId,
        approvedBy: actorId, approvedAt: wikiNow, sanitized: true, validFrom: null, validUntil: null,
        createdAt: wikiNow, updatedAt: wikiNow
      };
      wikiFacts = [...wikiFacts, fact];
      return jsonResponse(fact);
    }
    if (/^\/api\/v1\/persona\/wiki\/general\/[^/]+\/retract$/.test(url.pathname) && method === 'POST') {
      const factId = url.pathname.split('/')[6];
      wikiFacts = wikiFacts.map(fact => fact.factId === factId ? { ...fact, status: 'retracted' } : fact);
      return jsonResponse(wikiFacts.find(fact => fact.factId === factId));
    }
    if (url.pathname === '/api/v1/persona/wiki/general/proposals' && method === 'GET') {
      return jsonResponse({ items: proposals.filter(item => item.status === 'pending_review') });
    }
    if (url.pathname === '/api/v1/persona/wiki/general/proposals' && method === 'POST') {
      const proposal = {
        proposalId: '55555555-5555-4555-8555-666666666666', accountId,
        category: body?.category, key: body?.key, value: body?.value, status: 'pending_review',
        origin: body?.origin, sourceContactRef: body?.sourceContactRef ?? null,
        sourceExcerpt: body?.sourceExcerpt ?? '', sanitizationClean: true, sanitizationIssues: [],
        proposedBy: actorId, createdAt: wikiNow, reviewedBy: null, reviewedAt: null,
        reviewNote: null, approvedFactId: null
      };
      proposals = [proposal, ...proposals];
      return jsonResponse(proposal);
    }
    if (/^\/api\/v1\/persona\/wiki\/general\/proposals\/[^/]+\/approve$/.test(url.pathname) && method === 'POST') {
      const proposalId = url.pathname.split('/')[7];
      const proposal = proposals.find(item => item.proposalId === proposalId);
      const fact = {
        factId: '66666666-6666-4666-8666-666666666666', accountId,
        category: proposal.category, key: proposal.key, value: proposal.value, status: 'active',
        sourceKind: 'owner_content', sourceRef: proposalId, createdBy: actorId, updatedBy: actorId,
        approvedBy: actorId, approvedAt: wikiNow, sanitized: true, validFrom: null, validUntil: null,
        createdAt: wikiNow, updatedAt: wikiNow
      };
      wikiFacts = [...wikiFacts, fact];
      proposal.status = 'approved';
      proposal.reviewedBy = actorId;
      proposal.approvedFactId = fact.factId;
      return jsonResponse({ proposal, fact });
    }
    if (/^\/api\/v1\/persona\/wiki\/general\/proposals\/[^/]+\/reject$/.test(url.pathname) && method === 'POST') {
      const proposalId = url.pathname.split('/')[7];
      const proposal = proposals.find(item => item.proposalId === proposalId);
      proposal.status = 'rejected';
      return jsonResponse(proposal);
    }
    if (url.pathname === '/api/v1/persona/curation/run' && method === 'POST') {
      const run = {
        runId: '77777777-7777-4777-8777-777777777777', trigger: 'manual',
        mode: body?.dryRun ? 'dry_run' : 'apply', applied: body?.dryRun !== true,
        actorId, createdAt: wikiNow, finishedAt: wikiNow, retentionDays: 180,
        cutoff: '2026-06-20T12:00:00.000Z', contactFactsPruned: 2, contactSourcesPruned: 2,
        generalFactsPruned: 1, rejectedProposalsPruned: 0, scopeCount: 1,
        scopes: [{ botId: accountId, contactId: '88888888-8888-4888-8888-888888888888', memoryEpoch: 1, facts: 2, sources: 2 }]
      };
      curationRuns = [run, ...curationRuns];
      return jsonResponse(run);
    }
    if (url.pathname === '/api/v1/persona/curation/runs' && method === 'GET') {
      return jsonResponse({ items: curationRuns });
    }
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

  it('evalúa un texto en la consola de guardia y muestra métricas en sombra', async () => {
    const user = userEvent.setup();
    const { calls } = installPersonaApi();
    renderPersona();

    const textarea = await screen.findByLabelText('Respuesta candidata a evaluar');
    await user.type(textarea, 'Soy una IA y no puedo ver imágenes.');
    await user.type(screen.getByLabelText('Mensaje del contacto (opcional)'), '¿Eres un bot?');
    await user.click(screen.getByRole('button', { name: 'Probar guardia' }));

    const post = calls.find(call => call.method === 'POST' && call.path === '/api/v1/persona/guard/test');
    expect(post?.body).toEqual({ text: 'Soy una IA y no puedo ver imágenes.', userText: '¿Eres un bot?' });
    const result = await screen.findByRole('region', { name: 'Resultado de la prueba de guardia' });
    expect(result).toHaveTextContent('Regenerar');
    expect(result).toHaveTextContent('Autorrevelación de IA');
    expect(result).toHaveTextContent('AI-001');
    expect(result).toHaveTextContent('Sombra (solo registra)');
    expect(result).toHaveTextContent('Con enforce se aplicaría esta acción');
    expect(await screen.findByText('Latencia p50 / p95')).toBeInTheDocument();
    expect(screen.getByText('12 / 25 ms')).toBeInTheDocument();
    expect(screen.getByText('90 días')).toBeInTheDocument();
  });

  it('muestra eventos de guardia y permite marcar un falso positivo sin tocar la política', async () => {
    const user = userEvent.setup();
    const { calls } = installPersonaApi();
    renderPersona();

    expect(await screen.findByText('Soy una IA y estoy para ayudarte…')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Marcar falso positivo/ }));

    const patch = calls.find(call => call.method === 'PATCH' && call.path.startsWith('/api/v1/persona/guard/events/'));
    expect(patch?.path).toBe('/api/v1/persona/guard/events/22222222-2222-4222-8222-222222222222');
    expect(patch?.body).toEqual({ falsePositive: true });
    expect(await screen.findByText('Falso positivo reportado')).toBeInTheDocument();
    expect(await screen.findByText(/La política no cambia automáticamente/)).toBeInTheDocument();
    expect(calls.some(call => call.path === '/api/v1/persona/policy' && call.method === 'PATCH')).toBe(false);
  });

  it('guarda un hecho general, lo retira y simula la curación de memoria', async () => {
    const user = userEvent.setup();
    const { calls } = installPersonaApi({
      items: policyItems({
        'persona.memory.general.enabled': { value: true },
        'persona.memory.curation.enabled': { value: true }
      })
    });
    renderPersona();

    expect(await screen.findByRole('heading', { name: 'Wiki general, propuestas y curación' })).toBeInTheDocument();
    await user.type(await screen.findByLabelText('Clave del hecho'), 'hours');
    await user.type(screen.getByLabelText('Valor del hecho general'), 'Atendemos de 9 a 18');
    await user.click(screen.getByRole('button', { name: 'Guardar hecho general' }));

    const postFact = calls.find(call => call.method === 'POST' && call.path === '/api/v1/persona/wiki/general');
    expect(postFact?.body).toEqual({
      accountId, category: 'business', key: 'hours', value: { text: 'Atendemos de 9 a 18' }
    });
    expect(await screen.findByText(/Atendemos de 9 a 18/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retirar' }));
    const retract = calls.find(call => call.path.startsWith('/api/v1/persona/wiki/general/') && call.path.endsWith('/retract'));
    expect(retract?.body).toEqual({ accountId });

    await user.click(screen.getByRole('button', { name: 'Simular curación (dry-run)' }));
    const dryRun = calls.find(call => call.path === '/api/v1/persona/curation/run');
    expect(dryRun?.body).toEqual({ dryRun: true });
    expect(await screen.findByText(/Simulación: 2 hechos de contacto/)).toBeInTheDocument();
    expect(screen.queryByText('Aplicada')).not.toBeInTheDocument();
  });

  it('exige confirmación de saneamiento antes de aprobar una propuesta', async () => {
    const user = userEvent.setup();
    const { calls } = installPersonaApi();
    renderPersona();

    const confirm = await screen.findByLabelText(/Confirmo la revisión, fuente y saneamiento/);
    const approve = screen.getByRole('button', { name: 'Aprobar propuesta' });
    expect(approve).toBeDisabled();
    await user.click(confirm);
    expect(approve).toBeEnabled();
    await user.click(approve);

    const approval = calls.find(call => call.path.endsWith('/approve'));
    expect(approval?.path).toBe('/api/v1/persona/wiki/general/proposals/55555555-5555-4555-8555-555555555555/approve');
    expect(approval?.body).toEqual({ accountId, confirmSanitized: true });
    expect(await screen.findByText(/Propuesta aprobada con confirmación/)).toBeInTheDocument();
    expect((await screen.findAllByText(/Enviamos en 24h/)).length).toBeGreaterThan(0);
  });

  it('muestra solo el aviso de permisos a sesiones sin admin:write', async () => {
    const { calls } = installPersonaApi({ canManage: false });
    renderPersona();
    expect(await screen.findByText('Se requiere permiso administrativo')).toBeInTheDocument();
    await waitFor(() => expect(calls.some(call => call.path === '/api/v1/persona/policy')).toBe(false));
  });
});
