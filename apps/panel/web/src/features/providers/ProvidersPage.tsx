import { usePanelSession } from '../../app/usePanelSession';
import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Bot, RefreshCw, Save, ShieldAlert, Trash2 } from 'lucide-react';
import { useDraftGuard } from '../../app/AppShell';
import * as api from './api';
import type { AiConfig, AiProvider } from './api';
import {
  PROVIDER_PRESETS, emptyDraft, toDraft, parseModelIds, addModelId, toInput, toTestInput,
  catalogFromTest, describeKind, verificationBadgeLabel, formatCheckedAt,
  type Draft, type ModelCatalogPage, type CatalogRequest, type CatalogMutationRequest,
  type PendingActivation, type RoutingUpdate
} from './providersFormat';

export function ProvidersPage() {
  const queryClient = useQueryClient();
  const setGuard = useDraftGuard();
  const sessionQuery = usePanelSession();
  const canManage = sessionQuery.data?.actor.capabilities.includes('admin:write') === true;
  const configQuery = useQuery({ queryKey: ['ai', 'config'], queryFn: ({ signal }) => api.getAiConfig(signal), enabled: canManage });
  const audioCapsQuery = useQuery({ queryKey: ['ai', 'audio-capabilities'], queryFn: ({ signal }) => api.getAiAudioCapabilities(signal), enabled: canManage });
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [providerInUseId, setProviderInUseId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<api.AiTestResult | null>(null);
  const [catalog, setCatalog] = useState<ModelCatalogPage | null>(null);
  const [catalogRequest, setCatalogRequest] = useState<CatalogRequest | null>(null);
  const [modelQuery, setModelQuery] = useState('');
  const [selectedModelId, setSelectedModelId] = useState('');
  const [primaryModelByProvider, setPrimaryModelByProvider] = useState<Record<string, string>>({});
  const [pendingActivation, setPendingActivation] = useState<PendingActivation | null>(null);
  const [fallbackToReplace, setFallbackToReplace] = useState('');
  const lastAddedModelId = useRef<string | null>(null);
  const catalogRevision = useRef(0);
  const providerInUseNoticeRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    if (providerInUseId) providerInUseNoticeRef.current?.focus({ preventScroll: false });
  }, [providerInUseId]);

  // API keys stay in component state. Mutations read this ref so TanStack Query
  // only caches non-secret variables and responses never contain the key.
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const invalidate = async (result: AiConfig) => {
    queryClient.setQueryData(['ai', 'config'], result);
    await queryClient.invalidateQueries({ queryKey: ['ai', 'audit'] });
  };

  const save = useMutation({
    mutationFn: async () => {
      const current = draftRef.current;
      const priorIds = new Set(configQuery.data?.providers.map(provider => provider.id) ?? []);
      const input = toInput(current);
      const result = current.id
        ? await api.updateAiProvider(current.id, configQuery.data?.configVersion ?? 1, input)
        : await api.createAiProvider(input);
      const providerId = current.id ?? result.providers.find(provider =>
        !priorIds.has(provider.id) && provider.kind === current.kind && provider.name === current.name)?.id;
      return { result, providerId, modelIds: input.modelIds, preferredModelId: lastAddedModelId.current };
    },
    onSuccess: async ({ result, providerId, modelIds, preferredModelId }) => {
      await invalidate(result);
      setDraft(emptyDraft());
      clearCatalog();
      setTestResult(null);
      const selectedModelId = preferredModelId && modelIds.includes(preferredModelId) ? preferredModelId : modelIds[0];
      if (providerId && selectedModelId) {
        setPrimaryModelByProvider(current => ({ ...current, [providerId]: selectedModelId }));
      }
      lastAddedModelId.current = null;
      const primary = result.cascade[0];
      const savedProvider = result.providers.find(provider => provider.id === providerId);
      const alreadyPrimary = savedProvider?.enabled
        && (savedProvider.secretConfigured || savedProvider.auth === 'none')
        && primary?.providerId === providerId && modelIds.includes(primary.modelId);
      showFeedback(alreadyPrimary
        ? 'Proveedor guardado; su modelo principal sigue activo.'
        : 'Proveedor guardado. Aún no está activo: elige un modelo y pulsa «Usar como principal».', false);
      // Si el proveedor guardado es el principal, auto-verificar su audio.
      if (alreadyPrimary && providerId && selectedModelId) {
        probeAudio.mutate({ providerId, modelId: selectedModelId });
      }
    },
    onError: value => {
      showFeedback(value instanceof Error ? value.message : 'No se pudo guardar.', true);
      void queryClient.invalidateQueries({ queryKey: ['ai', 'config'] });
    }
  });

  const test = useMutation({
    mutationFn: () => api.testAiProvider({ mode: 'generation', provider: toTestInput(draftRef.current, true) }),
    onSuccess: result => {
      setTestResult(result);
      showFeedback(result.ok
        ? `Generación correcta: ${(result.text ?? '').slice(0, 80)}`
        : `Generación sin éxito (${result.code ?? 'sin código'}).`, !result.ok);
      // A saved provider/model keeps a durable badge; refresh it after the probe.
      void queryClient.invalidateQueries({ queryKey: ['ai', 'config'] });
    },
    onError: value => { showFeedback(value instanceof Error ? value.message : 'No se pudo probar la generación.', true); },
    onSettled: () => setDraft(current => ({ ...current, secret: '' }))
  });

  const discover = useMutation({
    mutationFn: async (request: CatalogMutationRequest) => {
      if (request.source === 'draft') {
        const result = await api.testAiProvider({
          mode: 'models', provider: toTestInput(draftRef.current),
          query: request.query, offset: request.offset, limit: 50
        });
        return { page: catalogFromTest(result, request), request };
      }
      if (!request.providerId) throw new Error('Proveedor no disponible.');
      const result = request.refresh
        ? await api.refreshAiModels(request.providerId, request.query, request.offset)
        : await api.getAiModels(request.providerId, request.query, request.offset);
      return { page: { ...result }, request };
    },
    onSuccess: ({ page, request }) => {
      if (request.revision !== catalogRevision.current) return;
      setCatalog(page);
      setCatalogRequest(request);
      setSelectedModelId(page.items[0] ?? '');
      if (page.available) {
        showFeedback(`IDs publicados por ${request.providerName}: ${page.total}. El catálogo no valida compatibilidad de generación.`, false);
      } else {
        showFeedback(`No hay catálogo automático para ${request.providerName}${page.code ? ` (${page.code})` : ''}. Puedes ingresar IDs manualmente.`, false);
      }
    },
    onError: (value, request) => {
      if (request.revision !== catalogRevision.current) return;
      showFeedback(value instanceof Error ? value.message : 'No se pudieron listar modelos.', true);
    }
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteAiProvider(id, configQuery.data?.configVersion ?? 1),
    onSuccess: async (result, id) => {
      await invalidate(result);
      setProviderInUseId(null);
      if (draft.id === id) setDraft(emptyDraft());
      clearCatalog();
      showFeedback('Proveedor eliminado.', false);
    },
    onError: async (value, id) => {
      if (value instanceof api.AiApiError && value.code === 'PROVIDER_IN_USE') {
        showProviderInUse(id);
        await queryClient.invalidateQueries({ queryKey: ['ai', 'config'] });
        return;
      }
      showFeedback(value instanceof Error ? value.message : 'No se pudo eliminar.', true);
    }
  });

  const activate = useMutation({
    mutationFn: (update: RoutingUpdate) => api.setAiRouting(update.expectedVersion, update.cascade),
    onSuccess: async (result, update) => {
      await invalidate(result);
      setPendingActivation(null);
      setFallbackToReplace('');
      const fallbackMessage = update.replacedFallback
        ? ' Se reemplazó la reserva elegida y se conservaron las demás válidas.'
        : ' Se conservaron las reservas válidas.';
      const unavailableMessage = update.removedUnavailable > 0
        ? ` Se retiraron ${update.removedUnavailable} paso(s) deshabilitado(s) o con un ID que ya no está guardado.`
        : '';
      showFeedback(`Modelo principal activado: ${update.providerName} · ${update.modelId}.${fallbackMessage}${unavailableMessage}`, false);
      // Auto-verificar la capacidad de audio del nuevo modelo principal.
      probeAudio.mutate({ providerId: update.providerId, modelId: update.modelId });
    },
    onError: value => {
      showFeedback(value instanceof Error ? value.message : 'No se pudo activar el modelo principal.', true);
      void queryClient.invalidateQueries({ queryKey: ['ai', 'config'] });
    }
  });

  const probeAudio = useMutation({
    mutationFn: ({ providerId, modelId }: { providerId: string; modelId: string }) => api.probeAiAudio(providerId, modelId),
    onSuccess: async result => {
      await queryClient.invalidateQueries({ queryKey: ['ai', 'audio-capabilities'] });
      const label = result.status === 'verified' ? 'acepta audio nativo y devuelve texto'
        : result.status === 'unsupported' ? 'rechaza el audio (solo texto)'
          : `sin resultado concluyente (${result.code ?? 'desconocido'})`;
      showFeedback(`Probe de audio · ${result.modelId}: ${label}.`, result.status === 'error');
    },
    onError: value => { showFeedback(value instanceof Error ? value.message : 'No se pudo probar el audio.', true); }
  });

  function audioStatus(providerId: string, modelId: string): api.AiAudioCapability['status'] {
    return audioCapsQuery.data?.items.find(item => item.providerId === providerId && item.modelId === modelId)?.status ?? 'unproven';
  }

  function audioBadgeLabel(status: api.AiAudioCapability['status']) {
    return status === 'verified' ? 'Audio nativo: verificado'
      : status === 'unsupported' ? 'Audio nativo: no soporta'
        : status === 'error' ? 'Audio nativo: error en probe'
          : 'Audio nativo: sin probar';
  }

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

  function showFeedback(message: string | null, isError: boolean) {
    setProviderInUseId(null);
    setFeedback(message);
    setError(isError);
  }

  function showProviderInUse(id: string) {
    setProviderInUseId(id);
    setFeedback(null);
    setError(false);
  }

  function guardLink(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (!discardGuard()) event.preventDefault();
  }

  function clearCatalog() {
    catalogRevision.current += 1;
    setCatalog(null);
    setCatalogRequest(null);
    setSelectedModelId('');
  }

  function loadDraft(next: Draft) {
    if (!discardGuard()) return;
    setDraft(next);
    lastAddedModelId.current = null;
    clearCatalog();
    setTestResult(null);
    setPendingActivation(null);
  }

  function selectPreset(kind: Draft['kind']) {
    if (kind === draft.kind || !discardGuard()) return;
    const preset = PROVIDER_PRESETS.find(item => item.kind === kind);
    setDraft({
      ...emptyDraft(), kind,
      name: preset?.name ?? kind,
      auth: 'bearer', baseUrl: '', secret: '', clearSecret: false
    });
    lastAddedModelId.current = null;
    clearCatalog();
    setTestResult(null);
  }

  function field<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(current => ({ ...current, [key]: value,
      ...(key === 'secret' && typeof value === 'string' && value ? { clearSecret: false } : {}) }));
    if (key === 'baseUrl' || key === 'auth' || key === 'secret' || key === 'clearSecret' || key === 'allowPrivateNetwork') clearCatalog();
  }

  function requestCatalog(request: CatalogRequest) {
    const revision = catalogRevision.current + 1;
    catalogRevision.current = revision;
    showFeedback(null, false);
    setCatalog(null);
    setSelectedModelId('');
    setCatalogRequest(request);
    discover.mutate({ ...request, revision });
  }

  function discoverDraft(offset = 0) {
    requestCatalog({ source: 'draft', providerId: draft.id, providerName: draft.name || 'el borrador', refresh: false,
      query: modelQuery, offset });
  }

  function discoverSaved(provider: AiProvider, refresh: boolean, offset = 0) {
    setModelQuery('');
    requestCatalog({ source: 'saved', providerId: provider.id, providerName: provider.name, refresh, query: '', offset });
  }

  function addDiscoveredModel() {
    if (!selectedModelId || !catalogRequest) return;
    if (catalogRequest.source === 'draft') {
      const exists = parseModelIds(draftRef.current.modelIds).includes(selectedModelId);
      setDraft(current => ({ ...current, modelIds: addModelId(current.modelIds, selectedModelId) }));
      lastAddedModelId.current = selectedModelId;
      showFeedback(exists ? `El ID ${selectedModelId} ya estaba guardado.` : `ID añadido al borrador: ${selectedModelId}. Guarda el proveedor para conservarlo.`, false);
      return;
    }
    const provider = configQuery.data?.providers.find(item => item.id === catalogRequest.providerId);
    if (!provider) { showFeedback('El proveedor ya no está disponible. Recarga la configuración.', true); return; }
    if (!discardGuard()) return;
    const next = toDraft(provider);
    const exists = parseModelIds(next.modelIds).includes(selectedModelId);
    next.modelIds = addModelId(next.modelIds, selectedModelId);
    setDraft(next);
    lastAddedModelId.current = selectedModelId;
    showFeedback(exists ? `El ID ${selectedModelId} ya estaba guardado.` : `ID añadido al borrador: ${selectedModelId}. Guarda el proveedor para conservarlo.`, false);
  }

  function requestDelete(id: string) {
    if (configQuery.data?.cascade.some(entry => entry.providerId === id)) {
      showProviderInUse(id);
      return;
    }
    if (!window.confirm('¿Eliminar este proveedor? La acción no se puede deshacer y se registrará en la auditoría.')) return;
    remove.mutate(id);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (discover.isPending) return;
    const modelIds = parseModelIds(draft.modelIds);
    const existing = draft.id ? configQuery.data?.providers.find(provider => provider.id === draft.id) : undefined;
    const needsSecret = draft.kind !== 'openai_compatible' || draft.auth === 'bearer';
    const secretAvailable = draft.secret.length > 0 || (existing?.secretConfigured === true && !draft.clearSecret);
    if (!draft.name.trim() || modelIds.length === 0) {
      showFeedback('Nombre y al menos un ID de modelo son obligatorios. Usa el catálogo o ingrésalo manualmente.', true); return;
    }
    if (draft.kind === 'openai_compatible' && !draft.baseUrl.trim()) {
      showFeedback('La URL base es obligatoria para el proveedor compatible personalizado.', true); return;
    }
    if (needsSecret && !secretAvailable && draft.enabled) {
      showFeedback('Ingresa la clave API para este proveedor antes de guardarlo.', true); return;
    }
    const usedInCascade = configQuery.data?.cascade.some(entry => entry.providerId === draft.id) === true;
    if (draft.id && usedInCascade && !draft.enabled) {
      // Deshabilitar un proveedor en cascada la rompería; exige retirarlo primero.
      showProviderInUse(draft.id);
      return;
    }
    save.mutate();
  }

  function selectedModel(provider: AiProvider) {
    const savedChoice = primaryModelByProvider[provider.id];
    if (savedChoice && provider.modelIds.includes(savedChoice)) return savedChoice;
    const current = configQuery.data?.cascade.find(entry => entry.providerId === provider.id)?.modelId;
    return current && provider.modelIds.includes(current) ? current : provider.modelIds[0] ?? '';
  }

  function activatePrimary(provider: AiProvider, modelId: string) {
    const config = configQuery.data;
    if (!config || !provider.enabled || !modelId) return;
    const target = { providerId: provider.id, modelId };
    const available = config.cascade.filter(entry => {
      const routedProvider = config.providers.find(item => item.id === entry.providerId);
      return routedProvider?.enabled === true && routedProvider.modelIds.includes(entry.modelId);
    });
    const removedUnavailable = config.cascade.length - available.length;
    const rest = available.filter(entry => !(entry.providerId === target.providerId && entry.modelId === target.modelId));
    const next = [target, ...rest];
    if (next.length <= 10) {
      activate.mutate({ expectedVersion: config.configVersion, cascade: next, providerId: provider.id,
        providerName: provider.name, modelId,
        removedUnavailable, replacedFallback: false });
      return;
    }
    setPendingActivation({ providerId: provider.id, modelId, expectedVersion: config.configVersion, removedUnavailable });
    setFallbackToReplace('');
  }

  function confirmActivation() {
    if (!pendingActivation || !fallbackToReplace) return;
    const config = configQuery.data;
    if (!config || config.configVersion !== pendingActivation.expectedVersion) {
      showFeedback('La configuración cambió mientras elegías. Recarga antes de activar el modelo.', true);
      void configQuery.refetch();
      return;
    }
    const provider = config.providers.find(item => item.id === pendingActivation.providerId);
    const available = config.cascade.filter(entry => {
      const routedProvider = config.providers.find(item => item.id === entry.providerId);
      return routedProvider?.enabled === true && routedProvider.modelIds.includes(entry.modelId);
    });
    const removed = available.some(entry => `${entry.providerId}:${entry.modelId}` === fallbackToReplace);
    if (!provider || !removed) {
      showFeedback('La reserva elegida ya no está en la cascada. Recarga y vuelve a intentarlo.', true);
      void configQuery.refetch();
      return;
    }
    const target = { providerId: pendingActivation.providerId, modelId: pendingActivation.modelId };
    const cascade = [target, ...available.filter(entry =>
      `${entry.providerId}:${entry.modelId}` !== fallbackToReplace
      && !(entry.providerId === target.providerId && entry.modelId === target.modelId))];
    activate.mutate({ expectedVersion: pendingActivation.expectedVersion, cascade, providerId: target.providerId,
      providerName: provider.name,
      modelId: target.modelId, removedUnavailable: pendingActivation.removedUnavailable, replacedFallback: true });
  }

  const config = configQuery.data;
  const catalogProviderName = catalogRequest?.source === 'draft'
    ? catalogRequest.providerName
    : config?.providers.find(provider => provider.id === catalogRequest?.providerId)?.name ?? catalogRequest?.providerName;

  return (
    <section className="system-page settings-page" aria-labelledby="providers-title">
      <header className="system-header">
        <div>
          <p className="eyebrow"><Bot aria-hidden="true" size={14} /> Asistente</p>
          <h1 id="providers-title">Proveedores de IA</h1>
          <p className="system-subtitle">Guarda la clave API en Brain, selecciona un ID publicado y actívalo como principal.</p>
          <nav className="assistant-subnav" aria-label="Secciones del asistente">
            <Link to="/assistant" onClick={guardLink}>Perfiles</Link>
            <span aria-current="page">Proveedores</span>
            <Link to="/assistant/routing" onClick={guardLink}>Modelo principal y reservas</Link>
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
          <div className="system-section-heading"><h2 id="providers-list-title">Proveedores guardados</h2>
            <button className="system-secondary-button" type="button" onClick={() => void configQuery.refetch()}>
              <RefreshCw aria-hidden="true" size={14} /> Actualizar
            </button>
          </div>
          {configQuery.isPending && <div className="system-state" role="status">Cargando proveedores…</div>}
          {configQuery.isError && <div className="system-state system-state-error" role="alert">No se pudo cargar la configuración de IA.</div>}
          <div className="settings-presets">
            {config?.providers.map(provider => {
              const modelId = selectedModel(provider);
              const routeIndex = config.cascade.findIndex(entry => entry.providerId === provider.id && entry.modelId === modelId);
              const routeLabel = routeIndex === 0 ? 'Principal'
                : routeIndex > 0 ? `Reserva · paso ${routeIndex + 1}` : 'Fuera de la cascada';
              const secretLabel = provider.secretConfigured ? `Configurada · ${provider.secretSource}`
                : provider.auth === 'none' ? 'No requiere clave' : 'Sin configurar';
              return <article className={`provider-card${routeIndex === 0 ? ' is-primary' : ''}`} key={provider.id}>
                <header className="provider-card-header">
                  <div className="provider-card-identity">
                    <h3>{provider.name}</h3>
                    <p className="provider-card-meta">
                      <span>{describeKind(provider.kind)}</span>
                      <span>{provider.modelIds.length} ID(s)</span>
                    </p>
                  </div>
                  <div className="provider-card-status">
                    <span className={`provider-status-pill ${routeIndex === 0 ? 'is-primary' : routeIndex > 0 ? 'is-reserve' : 'is-unrouted'}`}>
                      {routeLabel}
                    </span>
                    <span className={`provider-status-pill ${provider.enabled ? 'is-enabled' : 'is-disabled'}`}>
                      {provider.enabled ? 'Habilitado' : 'Deshabilitado'}
                    </span>
                  </div>
                </header>
                <p className={`provider-secret-status${provider.secretConfigured || provider.auth === 'none' ? '' : ' is-missing'}`}>
                  <span>Acceso</span><strong>{secretLabel}</strong>
                </p>
                {!provider.enabled && <p className="provider-inline-warning">Actívalo desde Editar para poder usarlo.</p>}
                {provider.enabled && !provider.secretConfigured && provider.auth !== 'none'
                  && <p className="provider-inline-warning">Agrega una clave API antes de activar este proveedor.</p>}
                {routeIndex >= 0 && <p className="provider-impact">Impacto: este proveedor sostiene {config.cascade.filter(entry => entry.providerId === provider.id).length} paso(s) de la cascada. Deshabilitarlo o cambiar su modelo exige retirarlo de la cascada primero.{' '}<Link to="/assistant/routing" onClick={guardLink}>Ver cascada</Link></p>}
                {providerInUseId === provider.id && <p ref={providerInUseNoticeRef} tabIndex={-1}
                  className="system-feedback is-error" role="alert">
                  Este proveedor aparece en la cascada. Primero retira todas sus filas (modelo principal y reservas),
                  guarda la cascada y vuelve a eliminarlo.{' '}<Link to="/assistant/routing" onClick={guardLink}>Abrir cascada</Link>
                </p>}
                <section className="provider-model-section" aria-label={`Modelos de ${provider.name}`}>
                  <div className="provider-section-heading">
                    <h4>Modelos configurados</h4><span>{provider.modelIds.length}</span>
                  </div>
                  {provider.modelIds.length > 0 ? <>
                    <label className="provider-model-choice">Modelo para activar como principal
                      <select aria-label={`Modelo para activar de ${provider.name}`} value={modelId}
                        onChange={event => {
                          const value = event.currentTarget.value;
                          setPrimaryModelByProvider(current => ({ ...current, [provider.id]: value }));
                        }}>
                        {provider.modelIds.map(model => <option key={model} value={model}>{model}</option>)}
                      </select>
                    </label>
                    <ul className="provider-model-list" aria-label={`Estado de modelos de ${provider.name}`}>
                      {provider.models.map(item => {
                        const checkedAt = formatCheckedAt(item.lastTest);
                        return <li key={item.modelId} className={`provider-model-item is-${item.state}`}>
                          <code>{item.modelId}</code>
                          <span className={`provider-model-badge is-${item.state}`}>{verificationBadgeLabel(item.state)}</span>
                          {checkedAt && <span className="provider-model-time">Última prueba: {checkedAt}</span>}
                          {item.code && <span className="provider-model-code">{item.code}</span>}
                        </li>;
                      })}
                    </ul>
                    <details className="provider-audio-details">
                      <summary>Pruebas de audio por modelo <span>{provider.modelIds.length}</span></summary>
                      <ul className="provider-audio-list" aria-label={`Capacidad de audio de ${provider.name}`}>
                        {provider.modelIds.map(model => {
                          const status = audioStatus(provider.id, model);
                          return <li key={model} className={`provider-audio-item is-${status}`}>
                            <code>{model}</code>
                            <span className="provider-audio-badge">{audioBadgeLabel(status)}</span>
                            <button className="system-secondary-button" type="button" disabled={probeAudio.isPending}
                              onClick={() => probeAudio.mutate({ providerId: provider.id, modelId: model })}>
                              {probeAudio.isPending ? 'Probando…' : 'Probar audio'}
                            </button>
                          </li>;
                        })}
                      </ul>
                    </details>
                  </> : <p className="provider-empty-models">No hay IDs guardados. Usa «Ver modelos» para descubrirlos.</p>}
                </section>
                <div className="system-card-actions">
                  <button className="system-secondary-button" type="button" disabled={discover.isPending}
                    onClick={() => loadDraft(toDraft(provider))}>Editar</button>
                  <button className="system-secondary-button" type="button" disabled={discover.isPending}
                    onClick={() => discoverSaved(provider, false)}>Ver modelos</button>
                  <button className="system-secondary-button" type="button" disabled={discover.isPending}
                    onClick={() => discoverSaved(provider, true)}>Redescubrir</button>
                  <button className="system-primary-button" type="button"
                    disabled={!provider.enabled || !modelId || (!provider.secretConfigured && provider.auth !== 'none') || activate.isPending}
                    onClick={() => activatePrimary(provider, modelId)}>
                    {activate.isPending ? 'Activando…' : 'Usar como principal'}
                  </button>
                  <button className="system-danger-button" type="button"
                    aria-label={`Eliminar ${provider.name}`} disabled={remove.isPending || discover.isPending}
                    onClick={() => requestDelete(provider.id)}><Trash2 aria-hidden="true" size={14} /> Eliminar</button>
                </div>
              </article>;
            })}
          </div>
          {config?.providers.length === 0 && <p className="system-help">Todavía no hay proveedores configurados.</p>}
        </section>

        {pendingActivation && <section className="system-section" aria-labelledby="activation-overflow-title">
          <h2 id="activation-overflow-title">Libera un paso para activar este modelo</h2>
          <p className="system-help">La cascada ya tiene 10 pasos, su máximo permitido. Elige una reserva para reemplazar; la nueva principal y las otras nueve se conservarán.</p>
          <div className="settings-grid">
            <label>Reserva que vas a reemplazar
              <select value={fallbackToReplace} onChange={event => setFallbackToReplace(event.currentTarget.value)}>
                <option value="">— Elegir reserva —</option>
                {(config?.cascade ?? []).filter(entry => {
                  const provider = config?.providers.find(item => item.id === entry.providerId);
                  return provider?.enabled === true && provider.modelIds.includes(entry.modelId);
                }).map((entry, index) => {
                  const provider = config?.providers.find(item => item.id === entry.providerId);
                  const value = `${entry.providerId}:${entry.modelId}`;
                  return <option key={value} value={value}>
                    Paso {index + 1} · {provider?.name ?? entry.providerId} · {entry.modelId}
                  </option>;
                })}
              </select>
            </label>
            <div className="system-card-actions">
              <button className="system-primary-button" type="button" disabled={!fallbackToReplace || activate.isPending}
                onClick={confirmActivation}>Confirmar y guardar</button>
              <button className="system-secondary-button" type="button" onClick={() => setPendingActivation(null)}>Cancelar</button>
            </div>
          </div>
        </section>}

        <section className="system-section" aria-labelledby="providers-form-title">
          <div className="system-section-heading"><h2 id="providers-form-title">{draft.id ? 'Editar proveedor' : 'Nuevo proveedor'}</h2></div>
          <form className="settings-grid provider-form" onSubmit={submit}>
            <label>Tipo<select value={draft.kind} disabled={Boolean(draft.id) || discover.isPending}
              onChange={event => selectPreset(event.currentTarget.value as Draft['kind'])}>
              {PROVIDER_PRESETS.map(preset => <option key={preset.kind} value={preset.kind}>{preset.label}</option>)}
            </select></label>
            <label>Nombre<input value={draft.name} maxLength={80} disabled={discover.isPending}
              onChange={event => field('name', event.currentTarget.value)} /></label>
            {draft.kind === 'openai_compatible' && <>
              <label>URL base<input value={draft.baseUrl} maxLength={512} placeholder="https://ejemplo.invalid/v1"
                disabled={discover.isPending}
                onChange={event => field('baseUrl', event.currentTarget.value)} /></label>
              <label>Autenticación<select value={draft.auth} disabled={discover.isPending}
                onChange={event => field('auth', event.currentTarget.value as Draft['auth'])}>
                <option value="bearer">Bearer</option><option value="none">Sin clave</option>
              </select></label>
              <label className="settings-check"><input type="checkbox" checked={draft.allowPrivateNetwork}
                disabled={discover.isPending}
                onChange={event => field('allowPrivateNetwork', event.currentTarget.checked)} /> Permitir red privada/local</label>
            </>}
            <p className="system-help provider-preset-help">
              {draft.kind === 'openai_compatible'
                ? 'El endpoint compatible usa tu URL base. Si no publica /models, puedes ingresar IDs manualmente.'
                : 'La URL y el protocolo se configuran automáticamente para este preset.'}
            </p>
            <label className="provider-models-field">Modelos (separados por coma)<input value={draft.modelIds} disabled={discover.isPending}
              onChange={event => field('modelIds', event.currentTarget.value)} placeholder="Descubre modelos o ingrésalos manualmente" /></label>
            <label>Timeout (ms)<input type="number" min={1000} max={300000} value={draft.timeoutMs}
              disabled={discover.isPending} onChange={event => field('timeoutMs', Number(event.currentTarget.value) || 1000)} /></label>
            <label className="settings-check"><input type="checkbox" checked={draft.enabled}
              disabled={discover.isPending}
              onChange={event => field('enabled', event.currentTarget.checked)} /> Habilitado</label>
            <label className="provider-secret-field">Clave (solo escritura)<input type="password" autoComplete="new-password" value={draft.secret}
              placeholder={draft.id ? 'Vacía conserva la clave guardada' : 'Ingresa la clave API'}
              disabled={discover.isPending}
              onChange={event => field('secret', event.currentTarget.value)} /></label>
            {draft.id && <label className="settings-check provider-clear-secret"><input type="checkbox" checked={draft.clearSecret}
              disabled={discover.isPending}
              onChange={event => {
                const checked = event.currentTarget.checked;
                if (checked) {
                  setDraft(current => ({ ...current, clearSecret: true, enabled: false, secret: '' }));
                  clearCatalog();
                } else {
                  field('clearSecret', false);
                }
              }} /> Borrar clave guardada y deshabilitar</label>}
            <div className="provider-form-footer">
              <div className="provider-verification" aria-labelledby="provider-verify-title">
              <h3 id="provider-verify-title">Verificación</h3>
              <p className="system-help">La prueba de generación hace una llamada real al proveedor con el primer ID; no guarda ni activa el borrador. La prueba de un proveedor guardado conserva su resultado.</p>
              <div className="system-card-actions">
                <button className="system-secondary-button" type="button" disabled={discover.isPending || test.isPending}
                  onClick={() => discoverDraft(0)}>{discover.isPending ? 'Buscando…' : 'Buscar modelos'}</button>
                <button className="system-secondary-button" type="button" disabled={test.isPending}
                  onClick={() => test.mutate()}>Probar generación sintética (primer ID)</button>
              </div>
              </div>
              <div className="system-card-actions">
              <button className="system-primary-button" type="submit" disabled={save.isPending || discover.isPending}>
                <Save aria-hidden="true" size={14} /> {save.isPending ? 'Guardando…' : 'Guardar proveedor'}
              </button>
              {draft.id && <button className="system-secondary-button" type="button"
                onClick={() => loadDraft(emptyDraft())}>Nuevo</button>}
              </div>
            </div>
          </form>
        </section>

        {catalog && <section className="system-section" aria-labelledby="models-title">
          <div className="system-section-heading"><h2 id="models-title">Descubrir modelos · {catalogProviderName} (desde {catalog.offset})</h2>
            <span className="system-permission">{catalog.total} resultado(s)</span>
          </div>
          <p className="system-help">
            {catalog.available
              ? 'El catálogo muestra IDs publicados por el proveedor; no confirma qué métodos admite cada ID.'
              : `Este proveedor no publicó un catálogo${catalog.code ? ` (${catalog.code})` : ''}. Puedes ingresar un ID manualmente.`}
            {catalog.cached ? ' Resultado en caché.' : ''}
          </p>
          {catalog.available && <p className="system-help"><span className="provider-model-badge is-discovered">Descubierto</span> Los IDs del catálogo no implican compatibilidad de generación.</p>}
          {catalogRequest && <form className="settings-grid provider-catalog-search" onSubmit={event => {
            event.preventDefault();
            requestCatalog({ ...catalogRequest, query: modelQuery, offset: 0, refresh: false });
          }}>
            <label>Filtrar modelos<input value={modelQuery} maxLength={128} disabled={discover.isPending}
              onChange={event => setModelQuery(event.currentTarget.value)} placeholder="Nombre o ID" /></label>
            <button className="system-secondary-button" type="submit" disabled={discover.isPending}>Buscar</button>
          </form>}
          {catalog.available && catalog.items.length > 0 && <div className="settings-grid provider-catalog-picker">
            <label>ID de modelo descubierto<select value={selectedModelId} onChange={event => setSelectedModelId(event.currentTarget.value)}>
              {catalog.items.map(model => <option key={model} value={model}>{model}</option>)}
            </select></label>
            <button className="system-secondary-button" type="button" onClick={addDiscoveredModel} disabled={!selectedModelId}>
              Agregar ID al borrador
            </button>
          </div>}
          {catalog.available && catalog.items.length === 0 && <p className="system-help">No hay IDs que coincidan con esta búsqueda.</p>}
          {catalog.nextOffset !== null && catalogRequest && <button className="system-secondary-button" type="button"
            disabled={discover.isPending} onClick={() => requestCatalog({ ...catalogRequest, offset: catalog.nextOffset ?? 0 })}>
            Siguiente página
          </button>}
        </section>}
        {testResult && <p className="system-feedback" role="status">
          Prueba de generación: {testResult.ok ? 'correcta' : `sin éxito (${testResult.code ?? 'desconocido'})`}
        </p>}
      </>}
    </section>
  );
}
