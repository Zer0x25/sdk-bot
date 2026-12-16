import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Info,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Undo2,
  UserRoundCog
} from 'lucide-react';
import { usePanelSession } from '../../app/usePanelSession';
import { useDraftGuard } from '../../app/AppShell';
import {
  PersonaApiError,
  getPersonaAudit,
  getPersonaPolicy,
  getPersonaPresets,
  patchPersonaPolicy,
  type PersonaPolicyAuditEntry,
  type PersonaPolicyItem,
  type PersonaPolicyResponse,
  type PersonaPolicyValue,
  type PersonaPreset
} from './api';
import {
  formatPersonaValue,
  groupPersonaItems,
  itemDisplayValue,
  itemLabel,
  projectedValues,
  sourceLabel,
  validatePersonaUpdates
} from './personaFormat';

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
      <input id={id} type="number" inputMode="numeric" step="1"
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

  const [draft, setDraft] = useState<Record<string, PersonaPolicyValue>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState(false);
  const [versionNotice, setVersionNotice] = useState<'conflict' | 'refresh' | null>(null);
  const [previewPreset, setPreviewPreset] = useState<PersonaPreset | null>(null);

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

  const items = policyQuery.data?.items ?? [];
  const version = policyQuery.data?.policyVersion ?? 0;
  const changes = Object.entries(draft).flatMap(([key, value]) => {
    const item = items.find(candidate => candidate.key === key);
    return item && item.value !== value ? [{ key, value }] : [];
  });
  const dirty = changes.length > 0;
  const projected = projectedValues(items, draft);
  const groups = groupPersonaItems(items);
  const modeItem = items.find(item => item.key === 'persona.mode');
  const disclosureItem = items.find(item => item.key === 'persona.disclosure');
  const modeOptions = Array.isArray(modeItem?.options) ? modeItem.options : [];
  const currentMode = projected.get('persona.mode');
  const currentDisclosure = projected.get('persona.disclosure');
  const enabled = projected.get('persona.enabled') === true;
  const memoryEnabled = projected.get('persona.memory.enabled') === true;
  const modeValue = typeof currentMode === 'string' ? currentMode : 'assistant';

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

          {policyQuery.isPending && <div className="system-state" role="status">Cargando política de persona…</div>}
          {policyQuery.isError && <div className="system-state system-state-error" role="alert">
            <p>{policyQuery.error instanceof Error ? policyQuery.error.message : 'No se pudo cargar la política de persona.'}</p>
            <button className="system-secondary-button" type="button" onClick={() => void policyQuery.refetch()}>
              <RefreshCw aria-hidden="true" size={14} /> Reintentar
            </button>
          </div>}

          {policyQuery.isSuccess && <form onSubmit={saveDraft}>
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

            {groups.map(group => (
              <section className="system-section" key={group.id} aria-labelledby={`persona-group-${group.id}`}>
                <div className="system-section-heading">
                  <div>
                    <h2 id={`persona-group-${group.id}`}>{group.label}</h2>
                    <p className="settings-summary">{group.description}</p>
                  </div>
                </div>
                {group.id === 'guard' && (
                  <p className="system-help">Los interruptores y parámetros de guardia quedan guardados desde ya; la detección OOC efectiva se conecta en la siguiente fase del plan.</p>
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
                          <label id={labelId} htmlFor={id} className="settings-label">{item.label}</label>
                          {changed && <span className="settings-dirty">Sin guardar</span>}
                          <code className="settings-key" title={`Origen: ${sourceLabel(item.source)}`}>{item.key}</code>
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
              </section>
            ))}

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
          </form>}

          <section className="system-section" aria-labelledby="persona-audit-title">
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
