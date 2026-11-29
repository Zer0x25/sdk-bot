import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Bot, RefreshCw, Save, ShieldAlert, Trash2 } from 'lucide-react';
import { useAssistantDraftGuard } from '../../app/AppShell';
import { getSession } from '../inbox/api';
import * as api from './api';
import type { AiConfig, AiProvider, AiProviderInput } from './api';

interface Draft {
  id?: string;
  kind: AiProvider['kind'];
  name: string;
  baseUrl: string;
  auth: 'none' | 'bearer';
  enabled: boolean;
  allowPrivateNetwork: boolean;
  timeoutMs: number;
  modelIds: string;
  secret: string;
  clearSecret: boolean;
}

function emptyDraft(): Draft {
  return {
    kind: 'openai_compatible', name: '', baseUrl: '', auth: 'bearer', enabled: true,
    allowPrivateNetwork: false, timeoutMs: 25_000, modelIds: '', secret: '', clearSecret: false
  };
}

function toDraft(provider: AiProvider): Draft {
  return {
    id: provider.id, kind: provider.kind, name: provider.name, baseUrl: provider.baseUrl ?? '',
    auth: provider.auth, enabled: provider.enabled, allowPrivateNetwork: provider.allowPrivateNetwork,
    timeoutMs: provider.timeoutMs, modelIds: provider.modelIds.join(', '), secret: '', clearSecret: false
  };
}

function toInput(draft: Draft): AiProviderInput {
  const modelIds = draft.modelIds.split(',').map(value => value.trim()).filter(Boolean);
  const input: AiProviderInput = {
    kind: draft.kind, name: draft.name, modelIds, timeoutMs: draft.timeoutMs,
    enabled: draft.enabled, allowPrivateNetwork: draft.allowPrivateNetwork, auth: draft.auth,
    baseUrl: draft.kind === 'openai_compatible' ? draft.baseUrl : null,
  };
  if (draft.id) input.id = draft.id;
  if (draft.secret) input.secret = { action: 'set', value: draft.secret };
  else if (draft.clearSecret) input.secret = { action: 'clear' };
  return input;
}

export function ProvidersPage() {
  const queryClient = useQueryClient();
  const setGuard = useAssistantDraftGuard();
  const sessionQuery = useQuery({ queryKey: ['ai', 'session'], queryFn: ({ signal }) => getSession(signal), staleTime: 30_000 });
  const canManage = sessionQuery.data?.actor.capabilities.includes('admin:write') === true;
  const configQuery = useQuery({ queryKey: ['ai', 'config'], queryFn: ({ signal }) => api.getAiConfig(signal), enabled: canManage });
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [testResult, setTestResult] = useState<api.AiTestResult | null>(null);
  const [models, setModels] = useState<api.AiModels | null>(null);
  const [modelsOffset, setModelsOffset] = useState(0);
  const [modelsProviderId, setModelsProviderId] = useState<string | null>(null);

  // El secreto vive solo en el estado local del formulario: las mutaciones leen
  // este ref en el momento de ejecutarse y nunca reciben la clave como variable.
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const invalidate = async (result: AiConfig) => {
    queryClient.setQueryData(['ai', 'config'], result);
    await queryClient.invalidateQueries({ queryKey: ['ai', 'audit'] });
  };

  const save = useMutation({
    mutationFn: () => {
      const current = draftRef.current;
      const input = toInput(current);
      return current.id
        ? api.updateAiProvider(current.id, configQuery.data?.configVersion ?? 1, input)
        : api.createAiProvider(input);
    },
    onSuccess: async result => {
      await invalidate(result);
      setDraft(emptyDraft());
      setTestResult(null);
      setFeedback('Proveedor guardado. La clave no se conserva en el navegador.');
      setError(false);
    },
    onError: value => { setFeedback(value instanceof Error ? value.message : 'No se pudo guardar.'); setError(true); }
  });

  const test = useMutation({
    mutationFn: ({ mode }: { mode: 'models' | 'generation' }) =>
      api.testAiProvider({ mode, provider: toInput(draftRef.current) }),
    onSuccess: (result, variables) => {
      setTestResult(result);
      setFeedback(variables.mode === 'generation'
        ? (result.ok ? `Generación correcta: ${(result.text ?? '').slice(0, 80)}` : `Generación sin éxito (${result.code ?? 'sin código'}).`)
        : (result.ok ? 'Descubrimiento correcto.' : `Descubrimiento no disponible (${result.code ?? 'sin código'}).`));
      setError(!result.ok);
    },
    onError: value => { setFeedback(value instanceof Error ? value.message : 'No se pudo probar.'); setError(true); },
    onSettled: () => setDraft(current => ({ ...current, secret: '' }))
  });

  const discover = useMutation({
    mutationFn: ({ id, refresh, offset }: { id: string; refresh: boolean; offset: number }) =>
      refresh ? api.refreshAiModels(id, '', offset) : api.getAiModels(id, '', offset),
    onSuccess: result => {
      setModels(result);
      setFeedback(`Modelos ${result.offset + 1}–${result.offset + result.items.length} de ${result.total}.`);
      setError(false);
    },
    onError: value => { setFeedback(value instanceof Error ? value.message : 'No se pudieron listar modelos.'); setError(true); }
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteAiProvider(id, configQuery.data?.configVersion ?? 1),
    onSuccess: async (result, id) => {
      await invalidate(result);
      if (draft.id === id) setDraft(emptyDraft());
      setFeedback('Proveedor eliminado.');
      setError(false);
    },
    onError: value => { setFeedback(value instanceof Error ? value.message : 'No se pudo eliminar.'); setError(true); }
  });

  const saved = configQuery.data?.providers.find(item => item.id === draft.id);
  const dirty = JSON.stringify(toInput(draft)) !== JSON.stringify(toInput(saved ? toDraft(saved) : emptyDraft()));

  useEffect(() => {
    setGuard(dirty);
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    const pop = () => {
      if (window.confirm('Hay cambios sin guardar en el proveedor. ¿Descartarlos y salir?')) setGuard(false);
      else window.history.pushState(null, '', window.location.href);
    };
    window.addEventListener('beforeunload', warn);
    window.addEventListener('popstate', pop);
    return () => {
      setGuard(false);
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('popstate', pop);
    };
  }, [dirty, setGuard]);

  function discardGuard() {
    return !dirty || window.confirm('Hay cambios sin guardar en el proveedor. ¿Descartarlos?');
  }

  function guardLink(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (!discardGuard()) event.preventDefault();
  }

  function loadDraft(next: Draft) {
    if (!discardGuard()) return;
    setDraft(next); setModels(null); setModelsOffset(0); setModelsProviderId(null); setTestResult(null);
  }

  function requestDelete(id: string) {
    if (!window.confirm('¿Eliminar este proveedor? La acción no se puede deshacer y se registrará en la auditoría.')) return;
    remove.mutate(id);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.name.trim() || draft.modelIds.trim().length === 0) {
      setFeedback('Nombre y al menos un modelo son obligatorios.'); setError(true); return;
    }
    save.mutate();
  }

  function field<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(current => ({ ...current, [key]: value }));
  }

  const config = configQuery.data;
  return (
    <section className="system-page settings-page" aria-labelledby="providers-title">
      <header className="system-header">
        <div>
          <p className="eyebrow"><Bot aria-hidden="true" size={14} /> Asistente</p>
          <h1 id="providers-title">Proveedores de IA</h1>
          <p className="system-subtitle">Claves write-only. La configuración persistente vive en el Brain, nunca en el navegador.</p>
          <nav className="assistant-subnav" aria-label="Secciones del asistente">
            <Link to="/assistant" onClick={guardLink}>Perfiles</Link>
            <span aria-current="page">Proveedores</span>
            <Link to="/assistant/routing" onClick={guardLink}>Cascada</Link>
          </nav>
        </div>
        {canManage ? <span className="system-permission">Versión {config?.configVersion ?? '—'}</span>
          : <span className="system-permission">Solo administración</span>}
      </header>

      {feedback && <p className={`system-feedback${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>{feedback}</p>}
      {sessionQuery.isSuccess && !canManage && (
        <div className="system-readonly" role="note"><ShieldAlert aria-hidden="true" size={22} />
          <div><h2>Se requiere permiso administrativo</h2><p>Necesitas <code>admin:write</code> para ver o cambiar proveedores.</p></div>
        </div>
      )}

      {canManage && <>
        <section className="system-section" aria-labelledby="providers-list-title">
          <div className="system-section-heading"><h2 id="providers-list-title">Proveedores configurados</h2>
            <button className="system-secondary-button" type="button" onClick={() => void configQuery.refetch()}>
              <RefreshCw aria-hidden="true" size={14} /> Actualizar
            </button>
          </div>
          {configQuery.isPending && <div className="system-state" role="status">Cargando proveedores…</div>}
          {configQuery.isError && <div className="system-state system-state-error" role="alert">No se pudo cargar la configuración de IA.</div>}
          <div className="settings-presets">
            {config?.providers.map(provider => (
              <article className="system-maintenance-card" key={provider.id}>
                <h3>{provider.name}</h3>
                <p><code>{provider.kind}</code> · {provider.modelIds.join(', ') || 'sin modelos'}</p>
                <p>Clave: {provider.secretConfigured ? `configurada (${provider.secretSource})` : 'sin configurar'}</p>
                <button className="system-secondary-button" type="button" onClick={() => loadDraft(toDraft(provider))}>Editar</button>
                {provider.kind === 'openai_compatible' && <>
                  <button className="system-secondary-button" type="button" onClick={() => {
                    setModelsProviderId(provider.id); setModelsOffset(0);
                    discover.mutate({ id: provider.id, refresh: false, offset: 0 });
                  }}>Ver modelos</button>
                  <button className="system-secondary-button" type="button" onClick={() => {
                    setModelsProviderId(provider.id); setModelsOffset(0);
                    discover.mutate({ id: provider.id, refresh: true, offset: 0 });
                  }}>Redescubrir</button>
                </>}
                <button className="system-danger-button" type="button"
                  aria-label={`Eliminar ${provider.name}`} disabled={remove.isPending}
                  onClick={() => requestDelete(provider.id)}><Trash2 aria-hidden="true" size={14} /> Eliminar</button>
              </article>
            ))}
          </div>
        </section>

        <section className="system-section" aria-labelledby="providers-form-title">
          <div className="system-section-heading"><h2 id="providers-form-title">{draft.id ? 'Editar proveedor' : 'Nuevo proveedor'}</h2></div>
          <form className="settings-grid" onSubmit={submit}>
            <label>Tipo<select value={draft.kind} disabled={Boolean(draft.id)}
              onChange={event => field('kind', event.currentTarget.value as Draft['kind'])}>
              <option value="gemini">Gemini</option><option value="groq">Groq</option>
              <option value="openrouter">OpenRouter</option><option value="openai_compatible">Compatible con OpenAI (custom)</option>
            </select></label>
            <label>Nombre<input value={draft.name} maxLength={80} onChange={event => field('name', event.currentTarget.value)} /></label>
            {draft.kind === 'openai_compatible' && <>
              <label>URL base<input value={draft.baseUrl} maxLength={512} placeholder="https://ejemplo.invalid/v1"
                onChange={event => field('baseUrl', event.currentTarget.value)} /></label>
              <label>Autenticación<select value={draft.auth} onChange={event => field('auth', event.currentTarget.value as Draft['auth'])}>
                <option value="bearer">Bearer</option><option value="none">Sin clave</option>
              </select></label>
              <label className="settings-check"><input type="checkbox" checked={draft.allowPrivateNetwork}
                onChange={event => field('allowPrivateNetwork', event.currentTarget.checked)} /> Permitir red privada/local</label>
            </>}
            <label>Modelos (separados por coma)<input value={draft.modelIds} onChange={event => field('modelIds', event.currentTarget.value)} /></label>
            <label>Timeout (ms)<input type="number" min={1000} max={300000} value={draft.timeoutMs}
              onChange={event => field('timeoutMs', Number(event.currentTarget.value) || 1000)} /></label>
            <label className="settings-check"><input type="checkbox" checked={draft.enabled}
              onChange={event => field('enabled', event.currentTarget.checked)} /> Habilitado</label>
            <label>Clave (solo escritura)<input type="password" autoComplete="off" value={draft.secret}
              onChange={event => field('secret', event.currentTarget.value)} /></label>
            {draft.id && <label className="settings-check"><input type="checkbox" checked={draft.clearSecret}
              onChange={event => field('clearSecret', event.currentTarget.checked)} /> Borrar clave guardada</label>}
            <div className="system-card-actions">
              <button className="system-primary-button" type="submit" disabled={save.isPending}>
                <Save aria-hidden="true" size={14} /> {save.isPending ? 'Guardando…' : 'Guardar'}
              </button>
              <button className="system-secondary-button" type="button" disabled={test.isPending}
                onClick={() => test.mutate({ mode: 'models' })}>Probar descubrimiento</button>
              <button className="system-secondary-button" type="button" disabled={test.isPending}
                onClick={() => test.mutate({ mode: 'generation' })}>Probar generación sintética</button>
              {draft.id && <button className="system-secondary-button" type="button"
                onClick={() => loadDraft(emptyDraft())}>Nuevo</button>}
            </div>
          </form>
        </section>

        {models && <section className="system-section" aria-labelledby="models-title">
          <h2 id="models-title">Modelos descubiertos ({models.total}) — desde {modelsOffset}</h2>
          <ul className="settings-audit">{models.items.map(item => <li key={item}><code>{item}</code></li>)}</ul>
          {models.nextOffset !== null && modelsProviderId && <button className="system-secondary-button" type="button"
            onClick={() => {
              setModelsOffset(models.nextOffset ?? 0);
              discover.mutate({ id: modelsProviderId, refresh: false, offset: models.nextOffset ?? 0 });
            }}>
            Siguiente página
          </button>}
        </section>}
        {testResult && <p className="system-feedback" role="status">
          Prueba: {testResult.ok ? 'correcta' : `sin éxito (${testResult.code ?? 'desconocido'})`}
        </p>}
      </>}
    </section>
  );
}
