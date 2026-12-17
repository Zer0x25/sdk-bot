import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ChevronDown,
  Flag,
  Info,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Undo2,
  UserRoundCog
} from 'lucide-react';
import { usePanelSession } from '../../app/usePanelSession';
import { useDraftGuard } from '../../app/AppShell';
import {
  PersonaApiError,
  getPersonaAudit,
  getPersonaGuardEvents,
  getPersonaGuardStats,
  getPersonaPolicy,
  getPersonaPresets,
  getPersonaProfiles,
  patchPersonaPolicy,
  setPersonaGuardFalsePositive,
  testPersonaGuard,
  type PersonaGuardEvent,
  type PersonaGuardTestResponse,
  type PersonaPolicyAuditEntry,
  type PersonaPolicyItem,
  type PersonaPolicyResponse,
  type PersonaPolicyValue,
  type PersonaPreset
} from './api';
import { PersonaMemorySection } from './PersonaMemorySection';
import { PersonaProfilesSection } from './PersonaProfilesSection';
import { PersonaContactOverridesSection } from './PersonaContactOverridesSection';
import { PersonaAnalyticsSection } from './PersonaAnalyticsSection';
import {
  PERSONA_GROUPS,
  formatPersonaValue,
  groupPersonaItems,
  guardCategoryLabel,
  guardClassifierLabel,
  guardModeLabel,
  guardVerdictLabel,
  itemDisplayValue,
  itemLabel,
  personaModeLabel,
  projectedValues,
  sourceLabel,
  validatePersonaUpdates
} from './personaFormat';

const PERSONA_TABS = [
  { id: 'politica', label: 'Política' },
  { id: 'guardia', label: 'Guardia' },
  { id: 'memoria', label: 'Memoria' },
  { id: 'perfiles', label: 'Perfiles' },
  { id: 'contactos', label: 'Por contacto' },
  { id: 'analitica', label: 'Analítica' },
  { id: 'auditoria', label: 'Auditoría' }
] as const;

type PersonaTabId = (typeof PERSONA_TABS)[number]['id'];

function SourceBadge({ item }: { item: PersonaPolicyItem }) {
  return (
    <span className={`settings-flag${item.source === 'runtime' ? ' settings-flag-runtime' : item.source === 'default' || item.source === 'derived' ? ' settings-flag-default' : ''}`}>
      {sourceLabel(item.source)}
    </span>
  );
}

function PolicyNumberField({ id, item, value, disabled, labelledBy, describedBy, invalid, onChange }: {
  id: string;
  item: PersonaPolicyItem;
  value: number;
  disabled: boolean;
  labelledBy: string;
  describedBy: string;
  invalid?: boolean;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? String(value);
  return (
    <div className="settings-control-group">
      <input id={id} type="number" inputMode="numeric" step={item.integer ? '1' : 'any'}
        min={typeof item.min === 'number' ? item.min : 0}
        max={typeof item.max === 'number' ? item.max : undefined}
        value={shown} disabled={disabled}
        aria-labelledby={labelledBy} aria-describedby={describedBy || undefined} aria-invalid={invalid || undefined}
        onChange={event => {
          const raw = event.currentTarget.value;
          setText(raw);
          if (raw === '') return;
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) onChange(parsed);
        }}
        onBlur={() => setText(null)} />
      {item.unit && <span className="settings-suffix">{item.unit}</span>}
    </div>
  );
}

function PolicySwitch({ id, value, disabled, labelledBy, describedBy, invalid, onChange }: {
  id: string;
  value: boolean;
  disabled: boolean;
  labelledBy: string;
  describedBy: string;
  invalid?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button id={id} type="button" role="switch" aria-checked={value}
      aria-labelledby={labelledBy} aria-describedby={describedBy || undefined} aria-invalid={invalid || undefined}
      className={`settings-switch${value ? ' is-on' : ''}`} disabled={disabled}
      onClick={() => onChange(!value)}>
      <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
      <span>{value ? 'Activado' : 'Desactivado'}</span>
    </button>
  );
}

function normalizeSearchText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function formatAuditValue(items: PersonaPolicyItem[], key: string, value: PersonaPolicyValue): string {
  const item = items.find(candidate => candidate.key === key);
  if (!item) return String(value);
  return formatPersonaValue(item, value);
}

export function PersonaPage() {
  const queryClient = useQueryClient();
  const setDraftGuard = useDraftGuard();
  const sessionQuery = usePanelSession();
  const canManage = sessionQuery.data?.actor.capabilities.includes('admin:write') === true;
  const policyQuery = useQuery({
    queryKey: ['persona', 'policy'],
    queryFn: ({ signal }) => getPersonaPolicy(signal),
    enabled: canManage,
    staleTime: 5_000,
    refetchOnWindowFocus: true
  });
  const auditQuery = useQuery({
    queryKey: ['persona', 'audit'],
    queryFn: ({ signal }) => getPersonaAudit(signal),
    enabled: canManage,
    staleTime: 5_000
  });
  const presetsQuery = useQuery({
    queryKey: ['persona', 'presets'],
    queryFn: ({ signal }) => getPersonaPresets(signal),
    enabled: canManage,
    staleTime: 30_000
  });
  const guardStatsQuery = useQuery({
    queryKey: ['persona', 'guard', 'stats'],
    queryFn: ({ signal }) => getPersonaGuardStats(signal),
    enabled: canManage,
    staleTime: 5_000,
    refetchOnWindowFocus: true
  });
  const guardEventsQuery = useQuery({
    queryKey: ['persona', 'guard', 'events'],
    queryFn: ({ signal }) => getPersonaGuardEvents({ limit: 20 }, signal),
    enabled: canManage,
    staleTime: 5_000,
    refetchOnWindowFocus: true
  });

  const [draft, setDraft] = useState<Record<string, PersonaPolicyValue>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState(false);
  const [versionNotice, setVersionNotice] = useState<'conflict' | 'refresh' | null>(null);
  const [previewPreset, setPreviewPreset] = useState<PersonaPreset | null>(null);
  const [guardText, setGuardText] = useState('');
  const [guardUserText, setGuardUserText] = useState('');
  const [guardResult, setGuardResult] = useState<PersonaGuardTestResponse | null>(null);
  const [guardError, setGuardError] = useState<string | null>(null);
  const [policySearch, setPolicySearch] = useState('');
  const [onlyDirtyPolicy, setOnlyDirtyPolicy] = useState(false);
  const [activeTab, setActiveTab] = useState<PersonaTabId>('politica');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(PERSONA_GROUPS.filter(group => group.id !== 'activation').map(group => group.id))
  );
  const [guardProfileKey, setGuardProfileKey] = useState('');
  const [eventsFilter, setEventsFilter] = useState<'all' | 'ooc' | 'fp'>('all');
  const [extraEvents, setExtraEvents] = useState<PersonaGuardEvent[]>([]);
  const [eventsCursor, setEventsCursor] = useState<string | null | undefined>(undefined);
  const [eventsLoadingMore, setEventsLoadingMore] = useState(false);

  const patchMutation = useMutation({
    mutationFn: (variables: {
      expectedVersion: number;
      updates: Array<{ key: string; value: PersonaPolicyValue }>;
      resetKeys?: string[];
      kind: 'manual' | 'reset';
    }) => patchPersonaPolicy(variables.expectedVersion, variables.updates, variables.resetKeys),
    onSuccess: async (result, variables) => {
      setDraft({});
      setFieldErrors({});
      setVersionNotice(null);
      queryClient.setQueryData(['persona', 'policy'], result);
      await queryClient.invalidateQueries({ queryKey: ['persona', 'audit'] });
      if (variables.kind === 'reset') {
        setFeedback(`Se restauraron ${variables.resetKeys?.length ?? 0} valor(es) al valor efectivo.`);
      } else {
        setFeedback(`Se guardaron ${variables.updates.length} cambio(s) de persona. Aplican al siguiente turno.`);
      }
      setFeedbackError(false);
    },
    onError: async (error: unknown) => {
      if (error instanceof PersonaApiError && error.status === 409) {
        setFieldErrors({});
        setVersionNotice('conflict');
        setFeedback(null);
        setFeedbackError(false);
        await queryClient.invalidateQueries({ queryKey: ['persona', 'policy'] });
        return;
      }
      if (error instanceof PersonaApiError && error.status === 422) {
        const knownKeys = new Set((queryClient.getQueryData<PersonaPolicyResponse>(['persona', 'policy'])?.items ?? []).map(item => item.key));
        const errors = Object.fromEntries(error.details.filter(detail => knownKeys.has(detail.field))
          .map(detail => [detail.field, detail.reason]));
        setFieldErrors(errors);
      }
      setFeedback(error instanceof Error ? error.message : 'No se pudo guardar la política de persona.');
      setFeedbackError(true);
    }
  });

  const profilesQuery = useQuery({
    queryKey: ['persona', 'profiles'],
    queryFn: ({ signal }) => getPersonaProfiles(signal),
    enabled: canManage,
    staleTime: 5_000
  });

  const guardTestMutation = useMutation({
    mutationFn: (input: { text: string; userText?: string; profileKey?: string }) => testPersonaGuard(input),
    onSuccess: result => {
      setGuardResult(result);
      setGuardError(null);
    },
    onError: (error: unknown) => {
      setGuardResult(null);
      setGuardError(error instanceof Error ? error.message : 'No se pudo evaluar el texto en la guardia.');
    }
  });

  const falsePositiveMutation = useMutation({
    mutationFn: (variables: { eventId: string; falsePositive: boolean }) =>
      setPersonaGuardFalsePositive(variables.eventId, variables.falsePositive),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['persona', 'guard', 'events'] }),
        queryClient.invalidateQueries({ queryKey: ['persona', 'guard', 'stats'] })
      ]);
      setFeedback('Evento de guardia actualizado. La política no cambia automáticamente: revisa las reglas o la estrictez.');
      setFeedbackError(false);
    },
    onError: (error: unknown) => {
      setFeedback(error instanceof Error ? error.message : 'No se pudo actualizar el evento de guardia.');
      setFeedbackError(true);
    }
  });

  const items = policyQuery.data?.items ?? [];
  const version = policyQuery.data?.policyVersion ?? 0;
  const changes = Object.entries(draft).flatMap(([key, value]) => {
    const item = items.find(candidate => candidate.key === key);
    return item && item.value !== value ? [{ key, value }] : [];
  });
  const dirty = changes.length > 0;
  const projected = projectedValues(items, draft);
  const groups = groupPersonaItems(items);
  const searchNeedle = normalizeSearchText(policySearch.trim());
  const visibleGroups = groups.map(group => ({
    ...group,
    items: group.items.filter(item => {
      const changed = Object.prototype.hasOwnProperty.call(draft, item.key) && item.value !== draft[item.key];
      if (onlyDirtyPolicy && !changed) return false;
      if (!searchNeedle) return true;
      return normalizeSearchText(`${item.label} ${item.key} ${item.description}`).includes(searchNeedle);
    })
  })).filter(group => group.items.some(item => item.key !== 'persona.mode'));
  const firstPageEvents = guardEventsQuery.data?.items ?? [];
  const allEvents = [...firstPageEvents, ...extraEvents.filter(item => !firstPageEvents.some(candidate => candidate.id === item.id))];
  const visibleEvents = eventsFilter === 'all' ? allEvents
    : eventsFilter === 'ooc' ? allEvents.filter(event => event.verdict !== 'allow')
      : allEvents.filter(event => event.falsePositive);
  const eventsHasMore = (eventsCursor === undefined ? guardEventsQuery.data?.nextCursor : eventsCursor) != null;
  const modeItem = items.find(item => item.key === 'persona.mode');
  const disclosureItem = items.find(item => item.key === 'persona.disclosure');
  const modeOptions = Array.isArray(modeItem?.options) ? modeItem.options : [];
  const currentMode = projected.get('persona.mode');
  const currentDisclosure = projected.get('persona.disclosure');
  const enabled = projected.get('persona.enabled') === true;
  const memoryEnabled = projected.get('persona.memory.enabled') === true;
  const modeValue = typeof currentMode === 'string' ? currentMode : 'assistant';

  useEffect(() => {
    if (!previewPreset) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setPreviewPreset(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewPreset]);

  useEffect(() => {
    setDraftGuard(dirty);
  }, [dirty, setDraftGuard]);
  useEffect(() => () => setDraftGuard(false), [setDraftGuard]);

  useEffect(() => {
    if (!dirty) return;
    const warnBeforeLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeave);
    return () => window.removeEventListener('beforeunload', warnBeforeLeave);
  }, [dirty]);

  useEffect(() => {
    if (!dirty) return;
    const pop = () => {
      if (window.confirm('Hay cambios sin guardar en Persona. ¿Descartarlos y salir?')) {
        setDraftGuard(false);
        return;
      }
      window.history.pushState(null, '', window.location.href);
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, [dirty, setDraftGuard]);

  // Un grupo con cambios sin guardar siempre se expande para no ocultar el
  // borrador que el operador está editando.
  useEffect(() => {
    if (changes.length === 0) return;
    const dirtyGroups = new Set(
      changes.map(change => items.find(item => item.key === change.key)?.group).filter(Boolean)
    );
    setCollapsedGroups(current => {
      let next = current;
      for (const groupId of dirtyGroups) {
        if (next.has(groupId as string)) {
          if (next === current) next = new Set(current);
          next.delete(groupId as string);
        }
      }
      return next;
    });
  }, [changes, items]);

  function toggleGroup(groupId: string) {
    setCollapsedGroups(current => {
      const next = new Set(current);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function handleTablistKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const index = PERSONA_TABS.findIndex(tab => tab.id === activeTab);
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = PERSONA_TABS[(index + delta + PERSONA_TABS.length) % PERSONA_TABS.length];
    setActiveTab(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
    event.preventDefault();
  }

  const panelClass = (id: PersonaTabId) => (activeTab === id ? '' : 'persona-tab-hidden');

  function setDraftValue(key: string, value: PersonaPolicyValue) {
    setFieldErrors({});
    const item = items.find(candidate => candidate.key === key);
    setDraft(current => {
      const next = { ...current };
      if (!item || item.value === value) delete next[key];
      else next[key] = value;
      return next;
    });
    setFeedback(null);
  }

  function discardDraft() {
    setDraft({});
    setFieldErrors({});
    setPreviewPreset(null);
    setVersionNotice(null);
    setFeedback('Cambios descartados.');
    setFeedbackError(false);
  }

  function applyPreset(preset: PersonaPreset) {
    const next = { ...draft };
    for (const entry of preset.values) {
      const item = items.find(candidate => candidate.key === entry.key);
      if (!item) continue;
      if (item.value === entry.value) delete next[entry.key];
      else next[entry.key] = entry.value;
    }
    setDraft(next);
    setFieldErrors({});
    setPreviewPreset(null);
    setVersionNotice(null);
    setFeedback(`Preset ${preset.label} cargado en el borrador. Guarda para aplicarlo.`);
    setFeedbackError(false);
  }

  function refreshPolicy() {
    if (dirty && !window.confirm('Hay cambios sin guardar. ¿Descartarlos y recargar?')) return;
    setDraft({});
    setFieldErrors({});
    setVersionNotice(null);
    void policyQuery.refetch();
  }

  function resetItem(item: PersonaPolicyItem) {
    if (dirty || patchMutation.isPending || versionNotice !== null) return;
    setFeedback(null);
    setFieldErrors({});
    patchMutation.mutate({ kind: 'reset', expectedVersion: version, updates: [], resetKeys: [item.key] });
  }

  function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changes.length === 0 || patchMutation.isPending || versionNotice !== null) return;
    const errors = validatePersonaUpdates(items, changes, draft);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFeedback('Revisa los valores indicados antes de guardar.');
      setFeedbackError(true);
      return;
    }
    setFieldErrors({});
    setFeedback(null);
    patchMutation.mutate({ kind: 'manual', expectedVersion: version, updates: changes });
  }

  function submitGuardTest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (guardTestMutation.isPending) return;
    if (!guardText.trim()) {
      setGuardResult(null);
      setGuardError('Escribe una respuesta candidata para evaluar.');
      return;
    }
    const userText = guardUserText.trim();
    guardTestMutation.mutate({
      text: guardText,
      ...(userText ? { userText } : {}),
      ...(guardProfileKey ? { profileKey: guardProfileKey } : {})
    });
  }

  function refreshGuardData() {
    setExtraEvents([]);
    setEventsCursor(undefined);
    void guardStatsQuery.refetch();
    void guardEventsQuery.refetch();
  }

  async function loadMoreEvents() {
    const cursor = eventsCursor === undefined ? guardEventsQuery.data?.nextCursor : eventsCursor;
    if (!cursor || eventsLoadingMore) return;
    setEventsLoadingMore(true);
    try {
      const page = await getPersonaGuardEvents({ limit: 20, cursor });
      setExtraEvents(current => [...current, ...page.items.filter(item => !current.some(candidate => candidate.id === item.id))]);
      setEventsCursor(page.nextCursor ?? null);
    } catch {
      setFeedback('No se pudieron cargar más eventos de guardia.');
      setFeedbackError(true);
    } finally {
      setEventsLoadingMore(false);
    }
  }

  function toggleFalsePositive(event: PersonaGuardEvent) {
    if (falsePositiveMutation.isPending) return;
    falsePositiveMutation.mutate({ eventId: event.id, falsePositive: !event.falsePositive });
  }

  const auditGroups = (() => {
    const grouped: Array<{ requestId: string; actorId: string; timestamp: string; entries: PersonaPolicyAuditEntry[] }> = [];
    for (const entry of [...(auditQuery.data?.items ?? [])].reverse()) {
      const last = grouped[grouped.length - 1];
      if (last && last.requestId === entry.requestId) last.entries.push(entry);
      else grouped.push({ requestId: entry.requestId, actorId: entry.actorId, timestamp: entry.timestamp, entries: [entry] });
    }
    return grouped.slice(0, 20);
  })();

  const presetPreviewChanges = previewPreset
    ? previewPreset.values.flatMap(entry => {
      const item = items.find(candidate => candidate.key === entry.key);
      if (!item) return [];
      const current = draft[entry.key] ?? itemDisplayValue(item, draft, projected);
      return current === entry.value ? [] : [{ key: entry.key, item, from: current, to: entry.value }];
    })
    : [];

  const sessionUnavailable = !sessionQuery.isPending && sessionQuery.isError;

  return (
    <section className="system-page settings-page persona-page" aria-labelledby="persona-title">
      <header className="system-header">
        <div>
          <p className="eyebrow"><UserRoundCog aria-hidden="true" size={14} /> Identidad y política en vivo</p>
          <h1 id="persona-title">Persona</h1>
          <p className="system-subtitle">Elige el modo, enciende o apaga la persona y sus módulos, y ajusta los límites que el Brain aplica en el siguiente turno sin reiniciar.</p>
        </div>
        {sessionQuery.isPending ? <span className="system-permission">Comprobando permisos…</span>
          : sessionQuery.isError ? <span className="system-permission" role="alert">No se pudo comprobar tu sesión.</span>
            : !canManage && <span className="system-permission">Solo administración</span>}
      </header>

      {sessionUnavailable && <div className="system-state system-state-error" role="alert">
        <p>No se pudo comprobar la sesión. Vuelve a intentarlo.</p>
        <button className="system-secondary-button" type="button" onClick={() => void sessionQuery.refetch()}>
          <RefreshCw aria-hidden="true" size={14} /> Reintentar
        </button>
      </div>}
      {sessionQuery.isSuccess && !canManage && (
        <div className="system-readonly" role="note">
          <ShieldAlert aria-hidden="true" size={22} />
          <div><h2>Se requiere permiso administrativo</h2><p>La política de persona solo está disponible para una sesión con <code>admin:write</code>.</p></div>
        </div>
      )}

      {sessionQuery.isSuccess && canManage && (
        <>
          {feedback && <p className={`system-feedback${feedbackError ? ' is-error' : ''}`} role={feedbackError ? 'alert' : 'status'}>{feedback}</p>}

          {versionNotice && (
            <div className="system-state system-state-error" role="alert">
              <p>La política cambió mientras guardabas. Tus cambios siguen aquí, pero deben reaplicarse sobre la versión nueva.</p>
              <div className="settings-version-actions">
                <button className="system-secondary-button" type="button" onClick={refreshPolicy} disabled={patchMutation.isPending}>
                  <RefreshCw aria-hidden="true" size={14} /> Descartar y recargar
                </button>
              </div>
            </div>
          )}

          <div className="settings-ephemeral" role="note">
            <Info aria-hidden="true" size={18} />
            <div>
              <strong>Los activadores se guardan en el Brain y aplican en caliente.</strong>
              <p>Las variables de entorno (como <code>BRAIN_PERSONA_ENABLED=0</code>) solo aportan el valor inicial: un cambio guardado aquí las reemplaza y se conserva tras reiniciar. Usa «Restaurar» para volver a la semilla de entorno o al valor predeterminado.</p>
              <p className="settings-source-legend">Origen: Guardado en Brain · Semilla de entorno · Predeterminado · Según modo.</p>
            </div>
          </div>

          <div className="persona-tabs" role="tablist" aria-label="Secciones de Persona" onKeyDown={handleTablistKeyDown}>
            {PERSONA_TABS.map(tab => (
              <button key={tab.id} id={`tab-${tab.id}`} type="button" role="tab"
                aria-selected={activeTab === tab.id} aria-controls={`panel-${tab.id}`}
                tabIndex={activeTab === tab.id ? 0 : -1} className="persona-tab"
                onClick={() => setActiveTab(tab.id)}>
                {tab.id === 'politica' && dirty ? `Política · ${changes.length} sin guardar`
                  : tab.id === 'guardia' && (guardStatsQuery.data?.falsePositiveReported ?? 0) > 0
                    ? `Guardia · ${guardStatsQuery.data?.falsePositiveReported} FP`
                    : tab.label}
              </button>
            ))}
          </div>

          {policyQuery.isPending && <div className="system-state" role="status">Cargando política de persona…</div>}
          {policyQuery.isError && <div className="system-state system-state-error" role="alert">
            <p>{policyQuery.error instanceof Error ? policyQuery.error.message : 'No se pudo cargar la política de persona.'}</p>
            <button className="system-secondary-button" type="button" onClick={() => void policyQuery.refetch()}>
              <RefreshCw aria-hidden="true" size={14} /> Reintentar
            </button>
          </div>}

          {policyQuery.isSuccess && (
            <form id="panel-politica" role="tabpanel" aria-labelledby="tab-politica"
              className={panelClass('politica')} onSubmit={saveDraft} tabIndex={0}>
            <section className="system-section" aria-labelledby="persona-mode-title">
              <div className="system-section-heading">
                <div>
                  <p className="eyebrow"><UserRoundCog aria-hidden="true" size={13} /> Modo</p>
                  <h2 id="persona-mode-title">Modo de persona — versión {version}</h2>
                  <p className="settings-summary">
                    {enabled ? 'Persona activa' : 'Persona desactivada (comportamiento de asistente actual)'} · {modeOptions.find(option => option.value === modeValue)?.label ?? modeValue} · divulgación: {disclosureItem ? formatPersonaValue(disclosureItem, currentDisclosure ?? 'always') : String(currentDisclosure ?? 'always')} · memoria: {memoryEnabled ? 'activada' : 'desactivada'}
                  </p>
                </div>
                <button className="system-secondary-button" type="button" onClick={refreshPolicy} disabled={policyQuery.isFetching}>
                  <RefreshCw aria-hidden="true" size={14} /> {policyQuery.isFetching ? 'Actualizando…' : 'Actualizar'}
                </button>
              </div>
              <div className="settings-presets" role="group" aria-label="Modo de persona">
                {modeOptions.map(option => (
                  <button key={option.value} id={`persona-mode-${option.value}`} type="button"
                    className={`system-maintenance-card settings-preset${modeValue === option.value ? ' is-active' : ''}`}
                    aria-pressed={modeValue === option.value}
                    onClick={() => setDraftValue('persona.mode', option.value)}
                    disabled={patchMutation.isPending}>
                    <h3>{option.label}</h3>
                    <p>{option.value === 'assistant' ? 'Asistente declarado, comportamiento actual.'
                      : option.value === 'persona' ? 'Personaje ficticio con voz y reglas propias.'
                        : option.value === 'double' ? 'Doble digital del dueño; requiere consentimiento.'
                          : 'Dueño e IA comparten el número; la IA no interrumpe cuando el dueño atiende.'}</p>
                  </button>
                ))}
              </div>
              {modeValue === 'double' && (
                <p className="system-inline-error" role="note">
                  El modo doble requiere consentimiento del dueño. Si eliges «Nunca, salvo seguridad», también exige revisión legal.
                </p>
              )}

              {presetsQuery.isSuccess && presetsQuery.data.items.length > 0 && (
                <div className="settings-custom-presets">
                  <div className="settings-custom-presets-heading">
                    <h3>Presets de contexto y memoria</h3>
                    <p>Cargan valores en el borrador; nada se aplica hasta guardar.</p>
                  </div>
                  <div className="settings-presets">
                    {presetsQuery.data.items.map(preset => (
                      <button key={preset.id} id={`persona-preset-${preset.id}`} type="button"
                        className="system-maintenance-card settings-preset"
                        onClick={() => setPreviewPreset(preset)} disabled={patchMutation.isPending}>
                        <h3>{preset.label}</h3>
                        <p>{preset.description}</p>
                      </button>
                    ))}
                  </div>
                  {previewPreset && (
                    <div className="settings-preset-modal" role="dialog" aria-modal="true" aria-label={`Preset ${previewPreset.label}`}>
                      <div className="settings-preset-heading">
                        <div>
                          <p className="eyebrow">Preset</p>
                          <h2>{previewPreset.label}</h2>
                        </div>
                        <button className="system-secondary-button" type="button" onClick={() => setPreviewPreset(null)}>Cerrar</button>
                      </div>
                      <p>{previewPreset.description}</p>
                      {presetPreviewChanges.length > 0 ? (
                        <div className="settings-preset-section">
                          <h3>Cambios que se cargarán en el borrador</h3>
                          <ul className="settings-preset-list">
                            {presetPreviewChanges.map(change => (
                              <li className="settings-preset-row" key={change.key}>
                                <span className="settings-preset-row-main">
                                  <strong>{change.item.label}</strong>
                                  <code>{change.key}</code>
                                </span>
                                <span className="settings-preset-values">
                                  <span>{formatPersonaValue(change.item, change.from)}</span>
                                  <span aria-hidden="true">→</span>
                                  <strong>{formatPersonaValue(change.item, change.to)}</strong>
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : <p className="settings-preset-empty">El borrador ya coincide con este preset.</p>}
                      <div className="settings-preset-actions">
                        <button className="system-secondary-button" type="button" onClick={() => setPreviewPreset(null)}>Cancelar</button>
                        <button className="system-primary-button" type="button" onClick={() => applyPreset(previewPreset)}>
                          Cargar en el borrador
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            <div className="persona-policy-tools" role="group" aria-label="Buscar y filtrar la política">
              <label htmlFor="persona-policy-search">Buscar en la política</label>
              <input id="persona-policy-search" type="search" value={policySearch}
                placeholder="Nombre, clave o tema… ej.: tokens, curación, guardia"
                onChange={event => setPolicySearch(event.currentTarget.value)}
                onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
              <label className="settings-check" htmlFor="persona-policy-dirty">
                <input id="persona-policy-dirty" type="checkbox" checked={onlyDirtyPolicy}
                  onChange={event => setOnlyDirtyPolicy(event.currentTarget.checked)} />
                Solo cambios sin guardar
              </label>
              {(policySearch.trim() || onlyDirtyPolicy) && (
                <span className="settings-hint">La lista muestra coincidencias; el borrador conserva todos tus cambios.</span>
              )}
            </div>

            {visibleGroups.map(group => {
              const collapsed = collapsedGroups.has(group.id);
              const dirtyInGroup = group.items.filter(item =>
                Object.prototype.hasOwnProperty.call(draft, item.key) && item.value !== draft[item.key]).length;
              return (
              <section className="system-section" key={group.id} aria-labelledby={`persona-group-${group.id}`}>
                <div className="system-section-heading">
                  <div>
                    <h2 id={`persona-group-${group.id}`}>
                      <button type="button" className="persona-accordion-toggle"
                        aria-expanded={!collapsed} aria-controls={`persona-group-panel-${group.id}`}
                        onClick={() => toggleGroup(group.id)}>
                        <ChevronDown aria-hidden="true" size={14} className={collapsed ? 'is-collapsed' : ''} />
                        <span>{group.label}</span>
                        <span className="persona-group-count">
                          {group.items.filter(item => item.key !== 'persona.mode').length} ajuste(s)
                          {dirtyInGroup > 0 ? ` · ${dirtyInGroup} sin guardar` : ''}
                        </span>
                      </button>
                    </h2>
                    <p className="settings-summary">{group.description}</p>
                  </div>
                </div>
                <div id={`persona-group-panel-${group.id}`} role="region" aria-label={group.label}
                  className={`persona-accordion-panel${collapsed ? ' is-collapsed' : ''}`}>
                {group.id === 'guard' && (
                  <p className="system-help">La guardia evalúa respuestas fuera de personaje (OOC). En sombra solo registra; en enforce regenera, aplica el respaldo o deriva a humano antes de guardar o enviar la respuesta.</p>
                )}
                <div className="settings-grid">
                  {group.items.filter(item => item.key !== 'persona.mode').map(item => {
                    const value = itemDisplayValue(item, draft, projected);
                    const changed = Object.prototype.hasOwnProperty.call(draft, item.key) && item.value !== draft[item.key];
                    const id = `persona-${item.key}`;
                    const labelId = `${id}-label`;
                    const descriptionId = `${id}-description`;
                    const hintId = `${id}-hint`;
                    const errorId = `${id}-error`;
                    const fieldError = fieldErrors[item.key];
                    const describedBy = [descriptionId, item.hint ? hintId : '', fieldError ? errorId : ''].filter(Boolean).join(' ');
                    return (
                      <div className={`settings-row${changed ? ' is-dirty' : ''}`} key={item.key}
                        role="group" aria-label={`Ajuste ${item.label}`} aria-describedby={descriptionId}>
                        <div className="settings-row-head">
                          <label id={labelId} htmlFor={id} className="settings-label" title={`${item.key} · Origen: ${sourceLabel(item.source)}`}>{item.label}</label>
                          {changed && <span className="settings-dirty">Sin guardar</span>}
                        </div>
                        <p id={descriptionId} className="settings-description">{item.description}</p>
                        <div className="settings-control">
                          {item.kind === 'boolean' ? (
                            <PolicySwitch id={id} value={value === true} disabled={patchMutation.isPending}
                              labelledBy={labelId} describedBy={describedBy} invalid={Boolean(fieldError)}
                              onChange={next => setDraftValue(item.key, next)} />
                          ) : item.kind === 'enum' ? (
                            <select id={id} value={String(value)} disabled={patchMutation.isPending}
                              aria-labelledby={labelId} aria-describedby={describedBy || undefined} aria-invalid={Boolean(fieldError) || undefined}
                              onChange={event => setDraftValue(item.key, event.currentTarget.value)}>
                              {(item.options ?? []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                          ) : item.kind === 'text' ? (
                            <input id={id} type="text" maxLength={512} value={String(value ?? '')} disabled={patchMutation.isPending}
                              aria-labelledby={labelId} aria-describedby={describedBy || undefined} aria-invalid={Boolean(fieldError) || undefined}
                              onChange={event => setDraftValue(item.key, event.currentTarget.value)} />
                          ) : (
                            <PolicyNumberField id={id} item={item} value={Number(value)}
                              disabled={patchMutation.isPending} labelledBy={labelId} describedBy={describedBy}
                              invalid={Boolean(fieldError)} onChange={next => setDraftValue(item.key, next)} />
                          )}
                        </div>
                        <div className="settings-meta">
                          <SourceBadge item={item} />
                          {item.hint && <span id={hintId} className="settings-hint">{item.hint}</span>}
                          {fieldError && <span id={errorId} className="settings-field-error" role="alert">{fieldError}</span>}
                          {item.source === 'runtime' && (
                            <button className="settings-reset" type="button" onClick={() => resetItem(item)}
                              disabled={dirty || patchMutation.isPending || versionNotice !== null}
                              title={dirty ? 'Guarda o descarta tus cambios antes de restaurar.' : 'Elimina el valor guardado y vuelve a la semilla o predeterminado.'}
                              aria-label={`Restaurar ${item.label} al valor efectivo`}>
                              <RotateCcw aria-hidden="true" size={12} /> Restaurar
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                </div>
              </section>
              );
            })}

            <div className={`settings-save-bar${dirty ? ' is-dirty' : ''}`} role="region" aria-label="Cambios de persona">
              <span className="settings-save-count" role="status">
                {dirty ? `${changes.length} cambio(s) sin guardar` : 'Sin cambios pendientes'}
              </span>
              <div className="settings-save-actions">
                <button className="system-secondary-button" type="button" onClick={discardDraft}
                  disabled={!dirty || patchMutation.isPending}>
                  <Undo2 aria-hidden="true" size={14} /> Descartar
                </button>
                <button className="system-primary-button" type="submit"
                  disabled={!dirty || patchMutation.isPending || versionNotice !== null}>
                  <Save aria-hidden="true" size={14} /> {patchMutation.isPending ? 'Guardando…' : `Guardar ${changes.length} cambio(s)`}
                </button>
              </div>
            </div>
            </form>
          )}

          <section className={`system-section persona-tab-panel ${panelClass('guardia')}`} id="panel-guardia" role="tabpanel"
            aria-labelledby="tab-guardia" tabIndex={0}>
            <div className="system-section-heading">
              <div>
                <p className="eyebrow"><ShieldCheck aria-hidden="true" size={13} /> Guardia OOC</p>
                <h2 id="persona-guard-console-title">Consola de prueba y métricas</h2>
                <p className="settings-summary">Evalúa una respuesta candidata con el mismo motor de guardia, sin enviar mensajes ni registrar eventos. Muestra la acción prevista según la política y el modo efectivo.</p>
              </div>
              <button className="system-secondary-button" type="button" onClick={refreshGuardData}
                disabled={guardStatsQuery.isFetching || guardEventsQuery.isFetching}>
                <RefreshCw aria-hidden="true" size={14} /> {guardStatsQuery.isFetching || guardEventsQuery.isFetching ? 'Actualizando…' : 'Actualizar guardia'}
              </button>
            </div>

            <div className="guard-console">
              <form className="guard-console-form" onSubmit={submitGuardTest}>
                <label htmlFor="persona-guard-text">Respuesta candidata a evaluar</label>
                <textarea id="persona-guard-text" value={guardText} rows={4}
                  placeholder="Pega aquí la respuesta que quieres probar, por ejemplo: «Soy una IA y no puedo ver imágenes»."
                  onChange={event => setGuardText(event.currentTarget.value)} />
                <label htmlFor="persona-guard-user-text">Mensaje del contacto (opcional)</label>
                <input id="persona-guard-user-text" type="text" value={guardUserText}
                  placeholder="Sirve para probar preguntas directas o situaciones de alto riesgo."
                  onChange={event => setGuardUserText(event.currentTarget.value)} />
                <label htmlFor="persona-guard-profile">Perfil (opcional)</label>
                <select id="persona-guard-profile" value={guardProfileKey}
                  onChange={event => setGuardProfileKey(event.currentTarget.value)}>
                  <option value="">Sin perfil (política global)</option>
                  {(profilesQuery.data?.items ?? []).map(entry => (
                    <option key={entry.key} value={entry.key}>
                      {entry.key} · {entry.profileName}{entry.error === 'SIDECAR_CORRUPT' ? ' (sidecar corrupto)' : ''}
                    </option>
                  ))}
                </select>
                {guardProfileKey && (
                  <span className="system-help">Con perfil, la prueba aplica su sidecar (modo, voz y guardia) como en el turno real.</span>
                )}
                <div className="guard-console-actions">
                  <button className="system-primary-button" type="submit"
                    disabled={guardTestMutation.isPending || !guardText.trim()}>
                    <Play aria-hidden="true" size={14} /> {guardTestMutation.isPending ? 'Evaluando…' : 'Probar guardia'}
                  </button>
                  <span className="system-help">No envía a WhatsApp ni al transporte; solo consulta el motor del Brain.</span>
                </div>
              </form>

              {guardError && <p className="system-inline-error" role="alert">{guardError}</p>}
              {guardResult && (
                <div className="guard-result" role="region" aria-label="Resultado de la prueba de guardia">
                  <div className="guard-result-head">
                    <span className={`guard-badge${guardResult.verdict === 'allow' ? ' is-allow' : ' is-ooc'}`}>
                      {guardVerdictLabel(guardResult.verdict)}
                    </span>
                    <span>Modo: <strong>{personaModeLabel(guardResult.mode)}</strong></span>
                    <span>Guardia: <strong>{guardModeLabel(guardResult.guardMode)}</strong></span>
                    <span>Clasificador: <strong>{guardClassifierLabel(guardResult.classifier)}</strong>{guardResult.classifierFailed ? ' (falló, se usaron reglas)' : ''}</span>
                    <span>Latencia: <strong>{guardResult.latencyMs} ms</strong></span>
                    <span className="guard-result-advisory">
                      {guardResult.wouldBlock
                        ? (guardResult.guardMode === 'enforce'
                          ? 'Acción aplicada en modo enforce antes de guardar o enviar.'
                          : 'Con enforce se aplicaría esta acción; en sombra solo se registra y el texto se envía tal cual.')
                        : 'Sin acción OOC detectada.'}
                    </span>
                  </div>
                  <div className="guard-tags">
                    {guardResult.categories.length === 0
                      ? <span className="system-help">Sin categorías detectadas.</span>
                      : guardResult.categories.map(category => (
                        <span className="guard-tag" key={category}>{guardCategoryLabel(category)}</span>
                      ))}
                    {guardResult.ruleIds.map(ruleId => <code className="guard-rule" key={ruleId}>{ruleId}</code>)}
                  </div>
                </div>
              )}

              <div className="guard-stats" aria-label="Métricas de guardia">
                {guardStatsQuery.isPending && <p className="system-help">Cargando métricas de guardia…</p>}
                {guardStatsQuery.isError && <p className="system-inline-error" role="alert">No se pudieron cargar las métricas de guardia.</p>}
                {guardStatsQuery.isSuccess && (
                  <>
                    <div className="guard-stat"><span>Falsos positivos</span><strong>{guardStatsQuery.data.falsePositiveReported} ({Math.round(guardStatsQuery.data.falsePositiveRate * 100)}%)</strong></div>
                    <div className="guard-stat"><span>Latencia p50 / p95</span><strong>{guardStatsQuery.data.latencyP50Ms ?? '—'} / {guardStatsQuery.data.latencyP95Ms ?? '—'} ms</strong></div>
                    <div className="guard-stat"><span>Retención</span><strong>{guardStatsQuery.data.retentionDays} días</strong></div>
                    <p className="guard-stat-note">
                      Política: {guardStatsQuery.data.personaEnabled ? 'persona activa' : 'persona desactivada'} · guardia {guardStatsQuery.data.guardEnabled ? 'activada' : 'desactivada'} · clasificador {guardClassifierLabel(guardStatsQuery.data.classifierPolicy)} · ejecución {guardModeLabel(guardStatsQuery.data.guardMode)}. El detalle por veredicto y periodo está en <button type="button" className="persona-inline-link" onClick={() => setActiveTab('analitica')}>Analítica avanzada</button>.
                    </p>
                  </>
                )}
              </div>
            </div>

            <div className="guard-events">
              <h3>Eventos recientes de guardia</h3>
              <div className="guard-tags" role="group" aria-label="Filtrar eventos de guardia">
                {([['all', `Todos (${allEvents.length})`], ['ooc', `OOC (${allEvents.filter(event => event.verdict !== 'allow').length})`], ['fp', `Falsos positivos (${allEvents.filter(event => event.falsePositive).length})`]] as const).map(([value, label]) => (
                  <button key={value} type="button" className={`system-secondary-button guard-filter${eventsFilter === value ? ' is-active' : ''}`}
                    aria-pressed={eventsFilter === value} onClick={() => setEventsFilter(value)}>{label}</button>
                ))}
              </div>
              {guardEventsQuery.isPending && <p className="system-help">Cargando eventos…</p>}
              {guardEventsQuery.isError && <p className="system-inline-error" role="alert">No se pudieron cargar los eventos de guardia.</p>}
              {guardEventsQuery.isSuccess && allEvents.length === 0 && (
                <p className="system-help">Todavía no hay evaluaciones registradas. Activa la persona y la guardia para empezar a medir.</p>
              )}
              {guardEventsQuery.isSuccess && allEvents.length > 0 && visibleEvents.length === 0 && (
                <p className="system-help">Ningún evento cargado coincide con el filtro elegido.</p>
              )}
              {guardEventsQuery.isSuccess && visibleEvents.length > 0 && (
                <ul className="guard-event-list">
                  {visibleEvents.map(event => (
                    <li className={`guard-event${event.falsePositive ? ' is-false-positive' : ''}`} key={event.id}>
                      <div className="guard-event-head">
                        <span className={`guard-badge${event.verdict === 'allow' ? ' is-allow' : ' is-ooc'}`}>
                          {guardVerdictLabel(event.verdict)}
                        </span>
                        <strong>{event.profileKey}</strong>
                        <time dateTime={event.createdAt} title={new Date(event.createdAt).toLocaleString('es-CL')}>
                          {new Date(event.createdAt).toLocaleString('es-CL')}
                        </time>
                        <span className="guard-event-meta">{guardModeLabel(event.guardMode)} · {guardClassifierLabel(event.classifier)} · {event.latencyMs} ms</span>
                        <button className="system-secondary-button" type="button"
                          onClick={() => toggleFalsePositive(event)}
                          disabled={falsePositiveMutation.isPending}>
                          <Flag aria-hidden="true" size={13} /> {event.falsePositive ? 'Quitar falso positivo' : 'Marcar falso positivo'}
                        </button>
                      </div>
                      <div className="guard-tags">
                        {event.categories.map(category => (
                          <span className="guard-tag" key={category}>{guardCategoryLabel(category)}</span>
                        ))}
                        {event.ruleIds.map(ruleId => <code className="guard-rule" key={ruleId}>{ruleId}</code>)}
                        {event.falsePositive && <span className="guard-tag is-flagged">Falso positivo reportado</span>}
                      </div>
                      {event.excerpt && <p className="guard-event-excerpt">{event.excerpt}</p>}
                    </li>
                  ))}
                </ul>
              )}
              {guardEventsQuery.isSuccess && eventsHasMore && (
                <button className="system-secondary-button" type="button" onClick={() => void loadMoreEvents()} disabled={eventsLoadingMore}>
                  <RefreshCw aria-hidden="true" size={14} /> {eventsLoadingMore ? 'Cargando…' : 'Mostrar más eventos'}
                </button>
              )}
              {guardEventsQuery.isSuccess && allEvents.some(event => event.falsePositive) && (
                <p className="system-help">Marcar un falso positivo no modifica la política automáticamente: revisa las reglas o la estrictez y guarda el ajuste si corresponde.</p>
              )}
            </div>
          </section>

          <div role="tabpanel" id="panel-memoria" aria-labelledby="tab-memoria" tabIndex={0} className={panelClass('memoria')}>
            <PersonaMemorySection
              canManage={canManage}
              generalEnabled={projected.get('persona.memory.general.enabled') === true}
              curationEnabled={projected.get('persona.memory.curation.enabled') === true}
            />
          </div>

          <div role="tabpanel" id="panel-perfiles" aria-labelledby="tab-perfiles" tabIndex={0} className={panelClass('perfiles')}>
            <PersonaProfilesSection canManage={canManage} />
          </div>

          <div role="tabpanel" id="panel-contactos" aria-labelledby="tab-contactos" tabIndex={0} className={panelClass('contactos')}>
            <PersonaContactOverridesSection
              canManage={canManage}
              overridesEnabled={projected.get('persona.overrides.contact.enabled') === true}
            />
          </div>

          <div role="tabpanel" id="panel-analitica" aria-labelledby="tab-analitica" tabIndex={0} className={panelClass('analitica')}>
            <PersonaAnalyticsSection canManage={canManage} />
          </div>

          <section className={`system-section ${panelClass('auditoria')}`} id="panel-auditoria" role="tabpanel"
            aria-labelledby="tab-auditoria" tabIndex={0}>
            <div className="system-section-heading">
              <div>
                <p className="eyebrow"><Activity aria-hidden="true" size={13} /> Auditoría</p>
                <h2 id="persona-audit-title">Cambios recientes de persona</h2>
              </div>
            </div>
            {auditQuery.isPending && <div className="system-state" role="status">Cargando auditoría…</div>}
            {auditQuery.isError && <p className="system-inline-error" role="alert">No se pudo cargar la auditoría de persona.</p>}
            {auditQuery.isSuccess && (auditQuery.data?.items.length ? (
              <ul className="settings-audit">
                {auditGroups.map(group => (
                  <li className="settings-audit-group" key={group.requestId}>
                    <div className="settings-audit-head">
                      <strong>{group.actorId === sessionQuery.data?.actor.id ? sessionQuery.data.actor.displayName : `Actor ${group.actorId.slice(0, 8)}…`}</strong>
                      <time dateTime={group.timestamp} title={new Date(group.timestamp).toLocaleString('es-CL')}>
                        {new Date(group.timestamp).toLocaleString('es-CL')}
                      </time>
                      <span className="settings-audit-count">{group.entries.length} cambio(s)</span>
                    </div>
                    <ul className="settings-audit-entries">
                      {group.entries.map((entry, index) => (
                        <li key={`${entry.key}-${index}`}>
                          <code>{itemLabel(items, entry.key)}</code>
                          <span>{formatAuditValue(items, entry.key, entry.oldValue)} → {formatAuditValue(items, entry.key, entry.newValue)}</span>
                          <span className={`settings-audit-action${entry.action === 'reset' ? ' is-reset' : ''}`}>
                            {entry.action === 'reset' ? 'Restaurado' : 'Cambio'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            ) : <p className="system-help">Todavía no hay cambios registrados.</p>)}
          </section>
        </>
      )}
    </section>
  );
}
