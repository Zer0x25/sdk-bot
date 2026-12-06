import { usePanelSession } from '../../app/usePanelSession';
import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Bot, RefreshCw, Save, ShieldAlert, Trash2 } from 'lucide-react';
import { useDraftGuard } from '../../app/AppShell';
import * as api from './api';
import type { AiConfig, AiProvider } from './api';

interface Candidate {
  providerId: string;
  modelId: string;
}

const MAX_CASCADE = 10;

function pairKey(entry: Candidate) {
  return `${entry.providerId}:${entry.modelId}`;
}

function providerName(provider: AiProvider | undefined, providerId: string) {
  return provider?.name ?? providerId;
}

export function RoutingPage() {
  const queryClient = useQueryClient();
  const setGuard = useDraftGuard();
  const sessionQuery = usePanelSession();
  const canManage = sessionQuery.data?.actor.capabilities.includes('admin:write') === true;
  const configQuery = useQuery({ queryKey: ['ai', 'config'], queryFn: ({ signal }) => api.getAiConfig(signal), enabled: canManage });
  const [auditOpen, setAuditOpen] = useState(false);
  const auditQuery = useQuery({
    queryKey: ['ai', 'audit'],
    queryFn: ({ signal }) => api.getAiAudit(signal),
    enabled: canManage && auditOpen,
  });
  const audioCapsQuery = useQuery({ queryKey: ['ai', 'audio-capabilities'], queryFn: ({ signal }) => api.getAiAudioCapabilities(signal), enabled: canManage });
  const [cascade, setCascade] = useState<AiConfig['cascade']>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [candidate, setCandidate] = useState('');
  const [pendingReplace, setPendingReplace] = useState<Candidate | null>(null);
  const [replaceIndex, setReplaceIndex] = useState('');

  useEffect(() => {
    if (configQuery.data) setCascade(configQuery.data.cascade);
  }, [configQuery.data]);

  const config = configQuery.data;
  const providers = config?.providers ?? [];
  const providerById = useMemo(() => new Map(providers.map(provider => [provider.id, provider])), [providers]);

  const errors = useMemo(() => {
    const list: string[] = [];
    const seen = new Set<string>();
    cascade.forEach((entry, index) => {
      const label = `Paso ${index + 1}`;
      const provider = providerById.get(entry.providerId);
      if (!entry.modelId) { list.push(`${label}: falta el modelo.`); return; }
      if (!provider) { list.push(`${label}: el proveedor ya no existe.`); return; }
      if (!provider.enabled) list.push(`${label}: ${provider.name} está deshabilitado.`);
      if (provider.auth !== 'none' && !provider.secretConfigured) {
        list.push(`${label}: ${provider.name} no tiene clave configurada.`);
      }
      if (!provider.modelIds.includes(entry.modelId)) {
        list.push(`${label}: ${provider.name} no tiene guardado el modelo ${entry.modelId}.`);
      }
      const key = pairKey(entry);
      if (seen.has(key)) list.push(`${label}: par duplicado (${provider.name} · ${entry.modelId}).`);
      seen.add(key);
    });
    return list;
  }, [cascade, providerById]);

  const availableCandidates = useMemo(() => {
    const used = new Set(cascade.map(pairKey));
    return providers
      .filter(provider => provider.enabled && (provider.secretConfigured || provider.auth === 'none'))
      .flatMap(provider => provider.modelIds.map(modelId => ({ providerId: provider.id, modelId })))
      .filter(entry => !used.has(pairKey(entry)));
  }, [cascade, providers]);

  const apply = async (result: AiConfig) => {
    queryClient.setQueryData(['ai', 'config'], result);
    setCascade(result.cascade);
    await queryClient.invalidateQueries({ queryKey: ['ai', 'audit'] });
  };

  const save = useMutation({
    mutationFn: () => api.setAiRouting(configQuery.data?.configVersion ?? 1, cascade),
    onSuccess: async result => { await apply(result); setFeedback('Cascada guardada.'); setError(false); },
    onError: async value => {
      if (value instanceof api.AiApiError && value.status === 409) {
        setFeedback('La configuración cambió mientras editabas. Recarga antes de guardar.');
        setError(true);
        await configQuery.refetch();
        return;
      }
      setFeedback(value instanceof Error ? value.message : 'No se pudo guardar la cascada.');
      setError(true);
    }
  });

  const dirty = JSON.stringify(cascade) !== JSON.stringify(config?.cascade ?? []);
  const canSave = dirty && errors.length === 0 && cascade.length > 0 && !save.isPending;

  useEffect(() => {
    setGuard(dirty);
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    const pop = () => {
      if (window.confirm('Hay cambios sin guardar en la cascada. ¿Descartarlos y salir?')) setGuard(false);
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
    return !dirty || window.confirm('Hay cambios sin guardar en la cascada. ¿Descartarlos?');
  }

  function guardLink(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (!discardGuard()) event.preventDefault();
  }

  function move(index: number, delta: number) {
    setCascade(current => {
      const target = index + delta;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function removeAt(index: number) {
    if (index === 0) {
      const next = cascade[1];
      const message = next
        ? `El paso 1 es el principal. Al quitarlo, ${providerName(providerById.get(next.providerId), next.providerId)} · ${next.modelId} será el nuevo principal. ¿Continuar?`
        : 'La cascada quedará sin pasos. ¿Continuar?';
      if (!window.confirm(message)) return;
    }
    setCascade(current => current.filter((_, i) => i !== index));
  }

  function addCandidate() {
    const entry = availableCandidates.find(item => pairKey(item) === candidate);
    if (!entry) return;
    if (cascade.length >= MAX_CASCADE) {
      setPendingReplace(entry);
      setReplaceIndex('');
      return;
    }
    setCascade(current => [...current, entry]);
    setCandidate('');
  }

  function confirmReplace() {
    if (!pendingReplace || !replaceIndex) return;
    const index = Number(replaceIndex);
    if (!Number.isInteger(index) || index < 1 || index >= cascade.length) return;
    setCascade(current => current.map((item, i) => (i === index ? pendingReplace : item)));
    setPendingReplace(null);
    setReplaceIndex('');
    setCandidate('');
  }

  function audioStatus(providerId: string, modelId: string): 'unproven' | 'verified' | 'unsupported' | 'error' {
    return audioCapsQuery.data?.items.find(item => item.providerId === providerId && item.modelId === modelId)?.status ?? 'unproven';
  }

  function audioLabel(status: 'unproven' | 'verified' | 'unsupported' | 'error') {
    return status === 'verified' ? 'Audio nativo: verificado'
      : status === 'unsupported' ? 'Audio nativo: no soporta'
        : status === 'error' ? 'Audio nativo: error en probe'
          : 'Audio nativo: sin probar';
  }

  const principal = cascade[0];
  const preview = cascade.length
    ? cascade.map((entry, index) => `${index + 1}. ${providerName(providerById.get(entry.providerId), entry.providerId)} · ${entry.modelId || '—'}`).join(' → ')
    : 'cascada vacía';
  const auditCount = auditQuery.data?.items.length;
  const auditSummary = auditCount === undefined
    ? 'Ver últimos cambios'
    : auditCount > 30 ? `Últimos 30 de ${auditCount}` : `${auditCount} ${auditCount === 1 ? 'registro' : 'registros'}`;

  return (
    <section className="system-page settings-page" aria-labelledby="routing-title">
      <header className="system-header">
        <div>
          <p className="eyebrow"><Bot aria-hidden="true" size={14} /> Asistente</p>
          <h1 id="routing-title">Cascada de proveedores</h1>
          <p className="system-subtitle">Orden de fallback. Un snapshot queda fijo durante cada generación.</p>
          <nav className="assistant-subnav" aria-label="Secciones del asistente">
            <Link to="/assistant" onClick={guardLink}>Perfiles</Link>
            <Link to="/assistant/providers" onClick={guardLink}>Proveedores</Link>
            <span aria-current="page">Modelo y Fallback 2</span>
          </nav>
        </div>
        {canManage ? <span className="system-permission">Versión {config?.configVersion ?? '—'}</span>
          : <span className="system-permission">Solo administración</span>}
      </header>

      {feedback && <p className={`system-feedback${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>{feedback}</p>}
      {sessionQuery.isSuccess && !canManage && (
        <div className="system-readonly" role="note"><ShieldAlert aria-hidden="true" size={22} />
          <div><h2>Se requiere permiso administrativo</h2><p>Necesitas <code>admin:write</code> para cambiar la cascada.</p></div>
        </div>
      )}

      {canManage && <>
        <section className="system-section" aria-labelledby="routing-principal-title">
          <div className="system-section-heading"><h2 id="routing-principal-title">Principal</h2>
            <button className="system-secondary-button" type="button" onClick={() => void configQuery.refetch()}>
              <RefreshCw aria-hidden="true" size={14} /> Recargar
            </button>
          </div>
          {principal?.modelId ? <article className="system-maintenance-card routing-principal">
            <h3>{providerName(providerById.get(principal.providerId), principal.providerId)} · {principal.modelId}</h3>
            <p>Paso 1 de {cascade.length}. Es el primer intento de cada generación.</p>
            <span className={`provider-audio-badge is-${audioStatus(principal.providerId, principal.modelId)}`}
              title="Capacidad de audio nativo confirmada por un probe real">
              {audioLabel(audioStatus(principal.providerId, principal.modelId))}
            </span>
          </article> : <p className="system-help">Todavía no hay un modelo principal.</p>}
        </section>

        <section className="system-section" aria-labelledby="routing-list-title">
          <div className="system-section-heading">
            <div>
              <h2 id="routing-list-title">Orden de intento</h2>
              <p className="system-help">El modelo principal se intenta primero; las reservas siguen este orden.</p>
            </div>
            <span className="routing-count">{cascade.length}/{MAX_CASCADE} pasos</span>
          </div>
          <ol className="routing-list">
            {cascade.map((entry, index) => (
              <li key={`${entry.providerId}:${entry.modelId}`} draggable
                className={index === 0 ? 'routing-step is-principal' : 'routing-step'}
                aria-label={`Paso ${index + 1}: ${entry.providerId}`}
                onDragStart={() => setDragIndex(index)}
                onDragOver={event => event.preventDefault()}
                onDrop={event => {
                  event.preventDefault();
                  if (dragIndex === null || dragIndex === index) return;
                  setCascade(current => {
                    const next = [...current];
                    const [moved] = next.splice(dragIndex, 1);
                    next.splice(index, 0, moved);
                    return next;
                  });
                  setDragIndex(null);
                }}>
                <div className="routing-step-head">
                  <span className="routing-index" aria-hidden="true">{index + 1}</span>
                  <span className={index === 0 ? 'provider-model-badge is-tested' : 'routing-step-name'}>
                    {index === 0 ? 'Principal' : `Reserva ${index}`}
                  </span>
                  <div className="routing-step-actions">
                    <button className="system-icon-button" type="button" aria-label={`Subir ${entry.providerId}`}
                      disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp aria-hidden="true" size={15} /></button>
                    <button className="system-icon-button" type="button" aria-label={`Bajar ${entry.providerId}`}
                      disabled={index === cascade.length - 1} onClick={() => move(index, 1)}><ArrowDown aria-hidden="true" size={15} /></button>
                    <button className="system-icon-button" type="button" aria-label={`Quitar ${entry.providerId}`}
                      onClick={() => removeAt(index)}><Trash2 aria-hidden="true" size={15} /></button>
                  </div>
                </div>
                <div className="routing-step-fields">
                  <label>
                    Proveedor
                    <select value={entry.providerId} onChange={event => {
                      const value = event.currentTarget.value;
                      setCascade(current => current.map((item, i) =>
                        i === index ? { ...item, providerId: value, modelId: '' } : item));
                    }}>
                      {providers.filter(provider => provider.enabled).map(provider => (
                        <option key={provider.id} value={provider.id}>{provider.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Modelo
                    <select value={entry.modelId} onChange={event => {
                      const value = event.currentTarget.value;
                      setCascade(current => current.map((item, i) =>
                        i === index ? { ...item, modelId: value } : item));
                    }}>
                      <option value="">Selecciona…</option>
                      {(providerById.get(entry.providerId)?.modelIds ?? []).map(model => (
                        <option key={model} value={model}>{model}</option>
                      ))}
                    </select>
                  </label>
                </div>
                {entry.modelId && <span className={`provider-audio-badge is-${audioStatus(entry.providerId, entry.modelId)}`}
                  title="Capacidad de audio nativo confirmada por un probe real">
                  {audioLabel(audioStatus(entry.providerId, entry.modelId))}
                </span>}
              </li>
            ))}
          </ol>
          {cascade.length === 0 && <p className="system-help">La cascada está vacía. Agrega una reserva para empezar.</p>}
          <div className="system-card-actions">
            <label>Agregar reserva
              <select aria-label="Agregar reserva" value={candidate} onChange={event => setCandidate(event.currentTarget.value)}>
                <option value="">— Par disponible —</option>
                {availableCandidates.map(entry => (
                  <option key={pairKey(entry)} value={pairKey(entry)}>
                    {providerName(providerById.get(entry.providerId), entry.providerId)} · {entry.modelId}
                  </option>
                ))}
              </select>
            </label>
            <button className="system-secondary-button" type="button" disabled={!candidate}
              onClick={addCandidate}>Agregar</button>
            <button className="system-primary-button" type="button" disabled={!canSave}
              onClick={() => save.mutate()}><Save aria-hidden="true" size={14} /> {save.isPending ? 'Guardando…' : 'Guardar cascada'}</button>
          </div>
        </section>

        {pendingReplace && <section className="system-section" aria-labelledby="routing-replace-title">
          <h2 id="routing-replace-title">Cascada llena: elige qué reserva reemplazar</h2>
          <p className="system-help">La cascada ya tiene {MAX_CASCADE} pasos. El principal y las reservas que no elijas se conservan; no se poda nada automáticamente.</p>
          <div className="settings-grid">
            <label>Reserva que vas a reemplazar
              <select aria-label="Reserva que vas a reemplazar" value={replaceIndex} onChange={event => setReplaceIndex(event.currentTarget.value)}>
                <option value="">— Elegir reserva —</option>
                {cascade.slice(1).map((entry, index) => (
                  <option key={pairKey(entry)} value={String(index + 1)}>
                    Paso {index + 2} · {providerName(providerById.get(entry.providerId), entry.providerId)} · {entry.modelId}
                  </option>
                ))}
              </select>
            </label>
            <div className="system-card-actions">
              <button className="system-primary-button" type="button" disabled={!replaceIndex}
                onClick={confirmReplace}>Confirmar reemplazo</button>
              <button className="system-secondary-button" type="button"
                onClick={() => { setPendingReplace(null); setReplaceIndex(''); }}>Cancelar</button>
            </div>
          </div>
        </section>}

        <section className="system-section" aria-labelledby="routing-impact-title">
          <h2 id="routing-impact-title">Impacto y validación</h2>
          <p className="system-help">El cambio afecta a todas las conversaciones que usan IA y se aplica a la siguiente generación; el snapshot en vuelo no cambia.</p>
          {errors.length > 0
            ? <ul className="routing-errors" role="alert">
              {errors.map(item => <li key={item}>{item}</li>)}
            </ul>
            : <p className={`routing-validation${dirty ? ' is-pending' : ''}`}>
              {dirty ? 'Cambios pendientes de guardar.' : 'La cascada guardada coincide con el orden mostrado.'}
            </p>}
          {dirty && <p className="routing-preview">Vista previa: {preview}</p>}
        </section>

        <section className="system-section routing-audit-section">
          <details className="routing-audit" onToggle={event => setAuditOpen(event.currentTarget.open)}>
            <summary>
              <h2 id="routing-audit-title">Auditoría operativa</h2>
              <span>{auditSummary}</span>
            </summary>
            <div className="routing-audit-content" aria-labelledby="routing-audit-title">
              {auditQuery.isPending && <div className="system-state" role="status">Cargando auditoría…</div>}
              {auditQuery.isError && <p className="system-inline-error" role="alert">
                {auditQuery.error instanceof Error ? auditQuery.error.message : 'No se pudo cargar la auditoría.'}
              </p>}
              {auditQuery.data?.items.length ? <ul className="settings-audit">
                {auditQuery.data.items.slice().reverse().slice(0, 30).map((item, index) => (
                  <li key={`${item.requestId}-${index}`}><code>{item.action}</code>
                    <span>{item.providerId ?? 'cascada'} · v{item.version}</span>
                    <span>{item.actor}</span>
                    <span>{item.fields.join(', ')}</span>
                    <time>{new Date(item.timestamp).toLocaleString('es-CL')}</time>
                  </li>
                ))}
              </ul> : auditQuery.isSuccess && <p className="system-help">Todavía no hay cambios registrados.</p>}
            </div>
          </details>
        </section>
      </>}
    </section>
  );
}