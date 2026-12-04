import { usePanelSession } from '../../app/usePanelSession';
import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Bot, RefreshCw, Save, ShieldAlert, Trash2 } from 'lucide-react';
import { useAssistantDraftGuard } from '../../app/AppShell';
import * as api from './api';
import type { AiConfig } from './api';

export function RoutingPage() {
  const queryClient = useQueryClient();
  const setGuard = useAssistantDraftGuard();
  const sessionQuery = usePanelSession();
  const canManage = sessionQuery.data?.actor.capabilities.includes('admin:write') === true;
  const configQuery = useQuery({ queryKey: ['ai', 'config'], queryFn: ({ signal }) => api.getAiConfig(signal), enabled: canManage });
  const auditQuery = useQuery({ queryKey: ['ai', 'audit'], queryFn: ({ signal }) => api.getAiAudit(signal), enabled: canManage });
  const audioCapsQuery = useQuery({ queryKey: ['ai', 'audio-capabilities'], queryFn: ({ signal }) => api.getAiAudioCapabilities(signal), enabled: canManage });
  const [cascade, setCascade] = useState<AiConfig['cascade']>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  useEffect(() => {
    if (configQuery.data) setCascade(configQuery.data.cascade);
  }, [configQuery.data]);

  const apply = async (result: AiConfig) => {
    queryClient.setQueryData(['ai', 'config'], result);
    setCascade(result.cascade);
    await queryClient.invalidateQueries({ queryKey: ['ai', 'audit'] });
  };

  const save = useMutation({
    mutationFn: () => api.setAiRouting(configQuery.data?.configVersion ?? 1, cascade),
    onSuccess: async result => { await apply(result); setFeedback('Cascada guardada.'); setError(false); },
    onError: value => { setFeedback(value instanceof Error ? value.message : 'No se pudo guardar la cascada.'); setError(true); }
  });
  function move(index: number, delta: number) {
    setCascade(current => {
      const next = [...current];
      const target = index + delta;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function addFallback() {
    const used = new Set(cascade.map(entry => `${entry.providerId}:${entry.modelId}`));
    const candidate = (configQuery.data?.providers ?? []).flatMap(provider =>
      provider.modelIds.map(modelId => ({ providerId: provider.id, modelId })))
      .find(entry => !used.has(`${entry.providerId}:${entry.modelId}`));
    if (!candidate) { setFeedback('No quedan pares proveedor/modelo disponibles.'); setError(true); return; }
    setCascade(current => [...current, candidate]);
  }

  const dirty = JSON.stringify(cascade) !== JSON.stringify(configQuery.data?.cascade ?? []);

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

  function audioStatus(providerId: string, modelId: string): 'unproven' | 'verified' | 'unsupported' | 'error' {
    return audioCapsQuery.data?.items.find(item => item.providerId === providerId && item.modelId === modelId)?.status ?? 'unproven';
  }

  function audioLabel(status: 'unproven' | 'verified' | 'unsupported' | 'error') {
    return status === 'verified' ? 'Audio nativo: verificado'
      : status === 'unsupported' ? 'Audio nativo: no soporta'
        : status === 'error' ? 'Audio nativo: error en probe'
          : 'Audio nativo: sin probar';
  }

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
            <span aria-current="page">Cascada</span>
          </nav>
        </div>
        {canManage ? <span className="system-permission">Versión {configQuery.data?.configVersion ?? '—'}</span>
          : <span className="system-permission">Solo administración</span>}
      </header>

      {feedback && <p className={`system-feedback${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>{feedback}</p>}
      {sessionQuery.isSuccess && !canManage && (
        <div className="system-readonly" role="note"><ShieldAlert aria-hidden="true" size={22} />
          <div><h2>Se requiere permiso administrativo</h2><p>Necesitas <code>admin:write</code> para cambiar la cascada.</p></div>
        </div>
      )}

      {canManage && <>
        <section className="system-section" aria-labelledby="routing-list-title">
          <div className="system-section-heading"><h2 id="routing-list-title">Orden de intento</h2>
            <button className="system-secondary-button" type="button" onClick={() => void configQuery.refetch()}>
              <RefreshCw aria-hidden="true" size={14} /> Recargar
            </button>
          </div>
          <ol className="routing-list">
            {cascade.map((entry, index) => (
              <li key={`${entry.providerId}:${entry.modelId}`} draggable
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
                <span className="routing-index" aria-hidden="true">{index + 1}</span>
                <label>
                  Proveedor
                  <select value={entry.providerId} onChange={event => setCascade(current => current.map((item, i) =>
                    i === index ? { ...item, providerId: event.currentTarget.value, modelId: '' } : item))}>
                    {(configQuery.data?.providers ?? []).filter(provider => provider.enabled).map(provider => (
                      <option key={provider.id} value={provider.id}>{provider.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Modelo
                  <select value={entry.modelId} onChange={event => setCascade(current => current.map((item, i) =>
                    i === index ? { ...item, modelId: event.currentTarget.value } : item))}>
                    <option value="">Selecciona…</option>
                    {(configQuery.data?.providers.find(provider => provider.id === entry.providerId)?.modelIds ?? []).map(model => (
                      <option key={model} value={model}>{model}</option>
                    ))}
                  </select>
                </label>
                {entry.modelId && <span className={`provider-audio-badge is-${audioStatus(entry.providerId, entry.modelId)}`}
                  title="Capacidad de audio nativo confirmada por un probe real">
                  {audioLabel(audioStatus(entry.providerId, entry.modelId))}
                </span>}
                <button className="system-icon-button" type="button" aria-label={`Subir ${entry.providerId}`}
                  onClick={() => move(index, -1)}><ArrowUp aria-hidden="true" size={15} /></button>
                <button className="system-icon-button" type="button" aria-label={`Bajar ${entry.providerId}`}
                  onClick={() => move(index, 1)}><ArrowDown aria-hidden="true" size={15} /></button>
                <button className="system-icon-button" type="button" aria-label={`Quitar ${entry.providerId}`}
                  onClick={() => setCascade(current => current.filter((_, i) => i !== index))}><Trash2 aria-hidden="true" size={15} /></button>
              </li>
            ))}
          </ol>
          <div className="system-card-actions">
            <button className="system-secondary-button" type="button" onClick={addFallback}>Agregar fallback</button>
            <button className="system-primary-button" type="button" disabled={!dirty || cascade.some(entry => !entry.modelId) || save.isPending}
              onClick={() => save.mutate()}><Save aria-hidden="true" size={14} /> {save.isPending ? 'Guardando…' : 'Guardar cascada'}</button>
          </div>
        </section>

        <section className="system-section" aria-labelledby="routing-audit-title">
          <h2 id="routing-audit-title">Auditoría reciente</h2>
          {auditQuery.isPending && <div className="system-state" role="status">Cargando auditoría…</div>}
          {auditQuery.data?.items.length ? <ul className="settings-audit">
            {auditQuery.data.items.slice().reverse().slice(0, 30).map((item, index) => (
              <li key={`${item.requestId}-${index}`}><code>{item.action}</code>
                <span>{item.providerId ?? 'cascada'} · v{item.version}</span>
                <time>{new Date(item.timestamp).toLocaleString('es-CL')}</time>
              </li>
            ))}
          </ul> : <p className="system-help">Todavía no hay cambios registrados.</p>}
        </section>
      </>}
    </section>
  );
}
