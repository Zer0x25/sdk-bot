import { usePanelSession } from '../../app/usePanelSession';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Copy,
  Download,
  Info,
  LockKeyhole,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X
} from 'lucide-react';
import { useDraftGuard } from '../../app/AppShell';
import { ConfigApiError, getConfig, getConfigAudit, patchConfig, type ConfigAuditEntry, type ConfigItem, type ConfigResponse, type ConfigValue } from './api';
import {
  catalogFor,
  catalogForItem,
  formatConfigValue,
  isLocked,
  lockReason,
  pendingRestartReason,
  sourceLabel
} from './configCatalog';
import { restartGateway } from '../system/api';
import { ConfigField, ReadonlyConfigValue } from './ConfigField';
import { validateConfigUpdates } from './configValidation';
import { PresetPreviewDialog } from './PresetPreviewDialog';
import {
  deleteCustomPreset as removeCustomPreset,
  loadCustomPresets,
  MAX_CUSTOM_PRESETS,
  saveCustomPreset as persistCustomPreset,
  validateCustomPresetName,
  type CustomPreset
} from './customPresets';
import {
  PRESETS,
  groupConfigItems,
  matchingPresetId,
  type Preset
} from './presets';
import {
  FILTERS, normalizeText, formatRelativeTime, matchesFilter,
  type PatchVariables, type PresetUndo, type FilterId
} from './settingsFormat';

function SourceBadges({ item }: { item: ConfigItem }) {
  return (
    <>
      {item.source === 'runtime' && (
        <span className="settings-flag settings-flag-runtime" title="Guardado en el Gateway: sobrevive reinicios y aplica a trabajos nuevos.">
          En vivo (guardado)
        </span>
      )}
      {item.source === 'env' && <span className="settings-flag">Anulado por entorno</span>}
      {item.source === 'default' && <span className="settings-flag settings-flag-default">Predeterminado</span>}
      {item.restartRequired && (
        <span className="settings-flag settings-flag-lock">
          <LockKeyhole aria-hidden="true" size={10} /> Requiere reinicio
        </span>
      )}
      {item.pendingRestart && (
        <span className="settings-flag settings-flag-lock" title={pendingRestartReason(item)}>
          Pendiente de reinicio
        </span>
      )}
    </>
  );
}

function presetFromCustom(customPreset: CustomPreset, index: number): Preset {
  return {
    id: `custom-${index}`,
    label: customPreset.name,
    description: 'Preset personalizado guardado en este navegador.',
    values: customPreset.values
  };
}

export function SettingsPage() {
  const queryClient = useQueryClient();
  const setDraftGuard = useDraftGuard();
  const sessionQuery = usePanelSession();
  const canManage = sessionQuery.data?.actor.capabilities.includes('admin:write') === true;
  const configQuery = useQuery({
    queryKey: ['settings', 'config'],
    queryFn: ({ signal }) => getConfig(signal),
    enabled: canManage,
    staleTime: 5_000,
    refetchOnWindowFocus: true
  });
  const auditQuery = useQuery({
    queryKey: ['settings', 'audit'],
    queryFn: ({ signal }) => getConfigAudit(signal),
    enabled: canManage,
    staleTime: 5_000
  });

  const [draft, setDraft] = useState<Record<string, ConfigValue>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [previewPreset, setPreviewPreset] = useState<Preset | null>(null);
  const [presetUndo, setPresetUndo] = useState<PresetUndo | null>(null);
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>(() => loadCustomPresets());
  const [customPresetName, setCustomPresetName] = useState('');
  const [customPresetNameError, setCustomPresetNameError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterId>('all');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  // La configuración cambió en el servidor (conflicto al guardar o al
  // actualizar). El borrador se conserva hasta que el usuario decida.
  const [versionNotice, setVersionNotice] = useState<'conflict' | 'refresh' | null>(null);

  const patchMutation = useMutation({
    mutationFn: (variables: PatchVariables) => patchConfig(
      variables.expectedVersion,
      variables.updates,
      variables.kind === 'reset' ? variables.resetKeys : undefined
    ),
    onSuccess: async (result, variables) => {
      setDraft({});
      setFieldErrors({});
      setVersionNotice(null);
      queryClient.setQueryData(['settings', 'config'], result);
      await queryClient.invalidateQueries({ queryKey: ['settings', 'audit'] });
      const shadowed = result.envOverrides?.length
        ? ` Sin efecto por entorno: ${result.envOverrides.map(entry => entry.key).join(', ')}.`
        : '';
      if (variables.kind === 'preset') {
        setPresetUndo({ label: variables.presetLabel, restore: variables.restore, version: result.configVersion });
        setFeedback(`Se aplicó el preset ${variables.presetLabel} (${variables.updates.length} ajuste(s)).${shadowed}`);
      } else if (variables.kind === 'undo') {
        setPresetUndo(null);
        setFeedback(`Se deshizo el preset ${variables.presetLabel}.`);
      } else if (variables.kind === 'reset') {
        setPresetUndo(null);
        setFeedback(`Se restauraron ${variables.resetKeys.length} ajuste(s) al valor efectivo.${shadowed}`);
      } else {
        // Un guardado manual crea una versión nueva: el inverso del preset ya no aplica.
        setPresetUndo(null);
        setFeedback(`Se guardaron ${variables.updates.length} ajuste(s).${shadowed}`);
      }
      setFeedbackError(false);
    },
    onError: async (error: unknown) => {
      // Un 409 no debe borrar el trabajo: conservamos el borrador y ofrecemos
      // reaplicarlo sobre la versión nueva o descartarlo explícitamente.
      if (error instanceof ConfigApiError && error.status === 409) {
        setFieldErrors({});
        setVersionNotice('conflict');
        setFeedback(null);
        setFeedbackError(false);
        await queryClient.invalidateQueries({ queryKey: ['settings', 'config'] });
        return;
      }
      if (error instanceof ConfigApiError && error.status === 422) {
        const knownKeys = new Set((queryClient.getQueryData<ConfigResponse>(['settings', 'config'])?.items ?? []).map(item => item.key));
        const errors = Object.fromEntries(error.details.filter(detail => knownKeys.has(detail.field))
          .map(detail => [detail.field, detail.reason]));
        setFieldErrors(errors);
        if (Object.keys(errors).length > 0) {
          setQuery('');
          setFilter('all');
        }
      }
      setFeedback(error instanceof Error ? error.message : 'No se pudo guardar la configuración.');
      setFeedbackError(true);
    }
  });

  const items = configQuery.data?.items ?? [];
  const entryForKey = (key: string) => {
    const item = items.find(candidate => candidate.key === key);
    return item ? catalogForItem(item) : catalogFor(key);
  };
  const version = configQuery.data?.configVersion ?? 0;
  const changes = Object.entries(draft).flatMap(([key, value]) => {
    const item = items.find(candidate => candidate.key === key);
    return item && item.value !== value ? [{ key, value }] : [];
  });
  const dirty = changes.length > 0;
  const editableCount = items.filter(item => !isLocked(item)).length;
  const readonlyCount = items.length - editableCount;
  const runtimeItems = items.filter(item => item.source === 'runtime');
  const pendingRestartItems = items.filter(item => item.pendingRestart === true);
  const restartChangeCount = changes.filter(change => items.find(item => item.key === change.key)?.restartRequired === true).length;

  const restartMutation = useMutation({
    mutationFn: () => restartGateway(),
    onSuccess: () => {
      setFeedback('Reinicio del Gateway lanzado. Al reconectar, los ajustes pendientes se aplicarán y este aviso desaparecerá.');
      setFeedbackError(false);
    },
    onError: (error: unknown) => {
      setFeedback(error instanceof Error ? error.message : 'No se pudo reiniciar el Gateway.');
      setFeedbackError(true);
    }
  });

  function requestRestart() {
    if (restartMutation.isPending) return;
    if (dirty && !window.confirm('Tienes cambios sin guardar en Ajustes. Se perderán si reinicias ahora. ¿Reiniciar igualmente?')) return;
    if (!window.confirm('Esto reinicia el Gateway: WhatsApp se desconecta unos segundos (la sesión y el historial se conservan) y los ajustes pendientes se aplican. ¿Continuar?')) return;
    restartMutation.mutate();
  }

  const normalizedQuery = normalizeText(query.trim());
  const visibleItems = items.filter(item => {
    if (!matchesFilter(item, filter, draft)) return false;
    if (normalizedQuery === '') return true;
    const entry = catalogForItem(item);
    return normalizeText(`${entry.label} ${item.key} ${entry.description}`).includes(normalizedQuery);
  });
  const groups = groupConfigItems(visibleItems);
  const filtersActive = normalizedQuery !== '' || filter !== 'all';
  const auditGroups = (() => {
    const grouped: Array<{ requestId: string; actorId: string; timestamp: string; entries: ConfigAuditEntry[] }> = [];
    for (const entry of [...(auditQuery.data?.items ?? [])].reverse()) {
      const last = grouped[grouped.length - 1];
      if (last && last.requestId === entry.requestId) last.entries.push(entry);
      else grouped.push({ requestId: entry.requestId, actorId: entry.actorId, timestamp: entry.timestamp, entries: [entry] });
    }
    return grouped.slice(0, 20);
  })();
  const seenVersion = useRef<number | null>(null);

  useEffect(() => {
    const current = configQuery.data?.configVersion;
    if (current === undefined) return;
    if (seenVersion.current === null) { seenVersion.current = current; return; }
    if (current === seenVersion.current) return;
    seenVersion.current = current;
    if (dirty && versionNotice === null) setVersionNotice('refresh');
  }, [configQuery.data?.configVersion, dirty, versionNotice]);

  function actorLabel(actorId: string): string {
    const me = sessionQuery.data?.actor;
    return me && me.id === actorId ? me.displayName : `Actor ${actorId.slice(0, 8)}…`;
  }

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
      if (window.confirm('Hay cambios sin guardar en Ajustes. ¿Descartarlos y salir?')) {
        setDraftGuard(false);
        return;
      }
      window.history.pushState(null, '', window.location.href);
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, [dirty, setDraftGuard]);

  function setDraftValue(key: string, value: ConfigValue) {
    setFieldErrors({});
    const item = items.find(candidate => candidate.key === key);
    setDraft(current => {
      const next = { ...current };
      // Si el usuario vuelve al valor efectivo, la clave deja de estar sucia.
      if (!item || item.value === value) delete next[key];
      else next[key] = value;
      return next;
    });
    setPresetUndo(null);
    setFeedback(null);
    setCopyState('idle');
  }

  function clearDraftValue(key: string) {
    setFieldErrors({});
    if (!Object.prototype.hasOwnProperty.call(draft, key)) return;
    setDraft(current => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    setPresetUndo(null);
    setFeedback(null);
    setCopyState('idle');
  }

  function resetItem(item: ConfigItem) {
    if (dirty || patchMutation.isPending || versionNotice !== null) return;
    setFeedback(null);
    setFieldErrors({});
    setCopyState('idle');
    patchMutation.mutate({ kind: 'reset', expectedVersion: version, updates: [], resetKeys: [item.key] });
  }

  function discardDraft() {
    setDraft({});
    setFieldErrors({});
    setPresetUndo(null);
    setVersionNotice(null);
    setCopyState('idle');
    setFeedback('Cambios descartados.');
    setFeedbackError(false);
  }

  function reapplyDraft() {
    if (patchMutation.isPending || configQuery.isFetching || changes.length === 0) return;
    if (!validateBeforePatch(changes)) return;
    setVersionNotice(null);
    setFeedback(null);
    patchMutation.mutate({ kind: 'manual', expectedVersion: version, updates: changes });
  }

  async function refreshConfig() {
    const previousVersion = version;
    const hadChanges = dirty;
    const result = await configQuery.refetch();
    if (result.data && hadChanges && result.data.configVersion !== previousVersion) {
      setVersionNotice('refresh');
      setFeedback(null);
    } else if (result.data) {
      setVersionNotice(null);
    }
  }

  function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changes.length === 0 || patchMutation.isPending || versionNotice !== null) return;
    if (!validateBeforePatch(changes)) return;
    setFeedback(null);
    patchMutation.mutate({ kind: 'manual', expectedVersion: version, updates: changes });
  }

  function validateBeforePatch(updates: Array<{ key: string; value: ConfigValue }>) {
    const errors = validateConfigUpdates(items, updates);
    if (Object.keys(errors).length === 0) return true;
    setFieldErrors(errors);
    setQuery('');
    setFilter('all');
    setFeedback('Revisa los valores indicados antes de guardar.');
    setFeedbackError(true);
    return false;
  }

  function selectPreset(preset: Preset) {
    if (!configQuery.data) return;
    if (preset.id === 'personalizado') {
      setPreviewPreset(null);
      setFeedback('Seleccionaste Personalizado. Edita las claves que necesites.');
      setFeedbackError(false);
      return;
    }
    setFeedback(null);
    setFeedbackError(false);
    setPreviewPreset(preset);
  }

  function closePresetPreview() {
    const triggerId = previewPreset ? `preset-${previewPreset.id}` : null;
    setPreviewPreset(null);
    if (triggerId) document.getElementById(triggerId)?.focus();
  }

  function confirmPresetPreview(updates: Array<{ key: string; value: ConfigValue }>) {
    if (!previewPreset) return;
    const preset = previewPreset;
    if (!preset || updates.length === 0) return;
    if (!validateBeforePatch(updates)) {
      setPreviewPreset(null);
      return;
    }
    const restore = updates.map(update => {
      const item = items.find(candidate => candidate.key === update.key);
      return { key: update.key, value: (item?.value ?? 0) as ConfigValue };
    });
    const triggerId = `preset-${previewPreset.id}`;
    setPreviewPreset(null);
    setFeedback(null);
    setVersionNotice(null);
    patchMutation.mutate({
      kind: 'preset',
      expectedVersion: version,
      updates,
      presetLabel: preset.label,
      restore
    });
    document.getElementById(triggerId)?.focus();
  }

  function saveCustomPreset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nameError = validateCustomPresetName(customPresetName, customPresets);
    if (nameError) {
      setCustomPresetNameError(nameError);
      return;
    }
    const values = Object.fromEntries(items
      .filter(item => !isLocked(item))
      .map(item => [item.key, draft[item.key] ?? item.value] as const));
    const result = persistCustomPreset(customPresetName, values, customPresets);
    if (!result.ok) {
      setCustomPresetNameError(result.error);
      return;
    }
    setCustomPresets(result.presets);
    setCustomPresetName('');
    setCustomPresetNameError(null);
    setFeedback(`Se guardó el preset ${customPresetName.trim()} en este navegador.`);
    setFeedbackError(false);
  }

  function deleteSavedPreset(preset: CustomPreset) {
    const result = removeCustomPreset(preset.name, customPresets);
    if (!result) {
      setFeedback('No se pudo eliminar el preset del almacenamiento local.');
      setFeedbackError(true);
      return;
    }
    setCustomPresets(result);
    setFeedback(`Se eliminó el preset ${preset.name}.`);
    setFeedbackError(false);
  }

  function undoPreset() {
    if (!presetUndo || presetUndo.restore.length === 0 || patchMutation.isPending) return;
    if (!validateBeforePatch(presetUndo.restore)) return;
    if (dirty && !window.confirm('Tienes cambios sin guardar. Deshacer el preset los descartará. ¿Continuar?')) {
      return;
    }
    if (version !== presetUndo.version && !window.confirm(
      'La configuración cambió después de aplicar el preset. Deshacer solo los valores del preset puede sobrescribir cambios de otra persona. ¿Continuar?'
    )) {
      return;
    }
    setFeedback(null);
    patchMutation.mutate({
      kind: 'undo',
      expectedVersion: version,
      updates: presetUndo.restore,
      presetLabel: presetUndo.label
    });
  }

  function clearFilters() {
    setQuery('');
    setFilter('all');
  }

  function tuningFragmentText(): string {
    const values = new Map<string, ConfigValue>();
    for (const item of runtimeItems) values.set(item.key, item.value);
    for (const [key, value] of Object.entries(draft)) values.set(key, value);
    return [...values].map(([key, value]) => `${key}=${String(value)}`).join('\n');
  }

  async function copyTuningFragment() {
    const fragment = tuningFragmentText();
    if (!fragment) return;
    try {
      if (!navigator.clipboard) throw new Error('NO_CLIPBOARD');
      await navigator.clipboard.writeText(fragment);
      setCopyState('copied');
    } catch {
      setCopyState('error');
    }
  }

  function downloadTuningFragment() {
    const fragment = tuningFragmentText();
    if (!fragment) return;
    const url = URL.createObjectURL(new Blob([`${fragment}\n`], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'sdk-bot-tuning.env';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const matchingCustomPreset = customPresets.find(preset => {
    const editableItems = items.filter(item => !isLocked(item));
    return editableItems.length > 0
      && editableItems.every(item => Object.prototype.hasOwnProperty.call(preset.values, item.key)
        && preset.values[item.key] === item.value);
  });
  const activePresetId = matchingCustomPreset
    ? null
    : configQuery.data ? matchingPresetId(items) : 'personalizado';
  const activePresetLabel = matchingCustomPreset?.name
    ?? PRESETS.find(candidate => candidate.id === activePresetId)?.label
    ?? 'Personalizado';
  const presetUndoAvailable = presetUndo !== null && presetUndo.version === version && !dirty && !patchMutation.isPending;

  const sessionUnavailable = !sessionQuery.isPending && sessionQuery.isError;
  const copyable = runtimeItems.length > 0 || dirty;

  return (
    <section className="system-page settings-page" aria-labelledby="settings-title">
      <header className="system-header">
        <div>
          <p className="eyebrow"><SlidersHorizontal aria-hidden="true" size={14} /> Configuración en vivo</p>
          <h1 id="settings-title">Ajustes</h1>
          <p className="system-subtitle">Edita los ajustes que se aplican a trabajos nuevos. Los anulados por entorno son solo lectura; los que requieren reinicio se guardan, avisan y se aplican al reiniciar.</p>
        </div>
        {sessionQuery.isPending ? <span className="system-permission">Comprobando permisos…</span>
          : sessionQuery.isError ? <span className="system-permission" role="alert">No se pudo comprobar tu sesión.</span>
            : !canManage && <span className="system-permission">Solo administración</span>}
      </header>

      {sessionUnavailable && <div className="system-state system-state-error" role="alert">
        <p>No se pudo comprobar la sesión. Vuelve a intentarlo.</p>
        <button className="system-secondary-button" type="button" onClick={() => void sessionQuery.refetch()}><RefreshCw aria-hidden="true" size={14} /> Reintentar</button>
      </div>}
      {sessionQuery.isSuccess && !canManage && (
        <div className="system-readonly" role="note">
          <ShieldAlert aria-hidden="true" size={22} />
          <div><h2>Se requiere permiso administrativo</h2><p>La configuración solo está disponible para una sesión con <code>admin:write</code>.</p></div>
        </div>
      )}

      {sessionQuery.isSuccess && canManage && (
        <>
          {feedback && <p className={`system-feedback${feedbackError ? ' is-error' : ''}`} role={feedbackError ? 'alert' : 'status'}>{feedback}</p>}

          {versionNotice && (
            <div className={`system-state${versionNotice === 'conflict' ? ' system-state-error' : ''}`}
              role={versionNotice === 'conflict' ? 'alert' : 'status'}>
              <p>{versionNotice === 'conflict'
                ? 'La configuración cambió mientras guardabas. Tus cambios siguen aquí.'
                : 'Hay una versión nueva de la configuración. Tus cambios siguen aquí.'}</p>
              <div className="settings-version-actions">
                <button className="system-primary-button" type="button" onClick={reapplyDraft}
                  disabled={patchMutation.isPending || configQuery.isFetching || changes.length === 0}>
                  <Save aria-hidden="true" size={14} /> Reaplicar mis cambios
                </button>
                <button className="system-secondary-button" type="button" onClick={discardDraft}
                  disabled={patchMutation.isPending}>
                  <Undo2 aria-hidden="true" size={14} /> Descartar y recargar
                </button>
              </div>
            </div>
          )}

          <div className="settings-ephemeral" role="note">
            <Info aria-hidden="true" size={18} />
            <div>
              <strong>Los overrides se guardan en el Gateway y sobreviven reinicios.</strong>
              <p>Aplican a trabajos nuevos al guardar; las claves que requieren reinicio quedan marcadas como pendientes hasta que el Gateway reinicie. La semilla al arrancar sigue siendo entorno, luego <code>.env.tuning</code>, luego el predeterminado. Puedes copiar el fragmento a <code>.env.tuning</code> para versionar la semilla.</p>
              <p className="settings-source-legend">Origen: Tuning (archivo) · En vivo (guardado) · Entorno (anula) · Predeterminado.</p>
            </div>
            <div className="settings-ephemeral-action">
              <button className="system-secondary-button" type="button" onClick={() => void copyTuningFragment()} disabled={!copyable}>
                <Copy aria-hidden="true" size={14} /> {copyState === 'copied' ? 'Fragmento copiado' : 'Copiar para .env.tuning'}
              </button>
              <button className="system-secondary-button" type="button" onClick={downloadTuningFragment} disabled={!copyable}>
                <Download aria-hidden="true" size={14} /> Descargar fragmento
              </button>
              <span className="settings-copy-status" role="status">
                {copyState === 'error' ? 'No se pudo copiar. Revisa el portapapeles.' : ''}
              </span>
            </div>
          </div>

          {pendingRestartItems.length > 0 && (
            <div className="settings-restart-banner" role="alert">
              <Info aria-hidden="true" size={18} />
              <div>
                <strong>Cambios guardados que aún no aplican</strong>
                <p>
                  Estas claves ya quedaron guardadas, pero el Gateway en ejecución sigue con el valor anterior hasta reiniciar:{' '}
                  {pendingRestartItems.map(item => catalogForItem(item).label).join(', ')}.
                </p>
                <ol>
                  <li>Reinicia el Gateway con el botón: la sesión de WhatsApp y el historial se conservan (desconexión breve).</li>
                  <li>Al reconectar, vuelve a esta página: el aviso desaparece cuando el valor aplicado coincida con el guardado.</li>
                </ol>
              </div>
              <button className="system-primary-button" type="button" onClick={requestRestart} disabled={restartMutation.isPending}>
                <RefreshCw aria-hidden="true" size={14} /> {restartMutation.isPending ? 'Reiniciando…' : 'Reiniciar Gateway'}
              </button>
            </div>
          )}

          <section className="system-section" aria-labelledby="settings-presets-title">
            <div className="system-section-heading">
              <div>
                <p className="eyebrow"><Activity aria-hidden="true" size={13} /> Perfiles</p>
                <h2 id="settings-presets-title">Presets de comportamiento</h2>
                <p className="settings-preset-active">Perfil efectivo: <strong>{activePresetLabel}</strong></p>
              </div>
            </div>
            <div className="settings-presets">
              {PRESETS.map(preset => (
                <button key={preset.id} id={`preset-${preset.id}`} type="button"
                  className={`system-maintenance-card settings-preset${activePresetId === preset.id ? ' is-active' : ''}`}
                  onClick={() => selectPreset(preset)} disabled={patchMutation.isPending}>
                  <h3>{preset.label}</h3>
                  <p>{preset.description}</p>
                </button>
              ))}
            </div>
            <div className="settings-custom-presets">
              <div className="settings-custom-presets-heading">
                <div>
                  <h3>Presets personalizados</h3>
                  <p>Guarda los valores editables actuales en este navegador ({customPresets.length}/{MAX_CUSTOM_PRESETS}).</p>
                </div>
              </div>
              <form className="settings-custom-preset-form" onSubmit={saveCustomPreset}>
                <label htmlFor="custom-preset-name">Nombre del preset</label>
                <div className="settings-custom-preset-form-controls">
                  <input id="custom-preset-name" type="text" value={customPresetName}
                    maxLength={40} autoComplete="off" aria-invalid={Boolean(customPresetNameError)}
                    aria-describedby={customPresetNameError ? 'custom-preset-name-error' : 'custom-preset-name-help'}
                    onChange={event => {
                      setCustomPresetName(event.currentTarget.value);
                      setCustomPresetNameError(null);
                    }} />
                  <button className="system-primary-button" type="submit"
                    disabled={customPresets.length >= MAX_CUSTOM_PRESETS || patchMutation.isPending}>
                    <Save aria-hidden="true" size={14} /> Guardar preset
                  </button>
                </div>
                {customPresetNameError
                  ? <span id="custom-preset-name-error" className="settings-field-error" role="alert">{customPresetNameError}</span>
                  : <span id="custom-preset-name-help" className="settings-custom-preset-help">
                    Se incluyen los cambios editables del borrador; aplicar después pedirá confirmación.
                  </span>}
                {customPresets.length >= MAX_CUSTOM_PRESETS
                  && <span className="settings-custom-preset-help">Elimina un preset para guardar otro.</span>}
              </form>
              {customPresets.length > 0 ? (
                <div className="settings-custom-preset-list">
                  {customPresets.map((preset, index) => {
                    const isActive = matchingCustomPreset?.name === preset.name;
                    return (
                      <article className={`settings-custom-preset${isActive ? ' is-active' : ''}`} key={preset.name}>
                        <div className="settings-custom-preset-details">
                          <h4>{preset.name}{isActive && <span className="settings-custom-preset-active">Activo</span>}</h4>
                          <p>{Object.keys(preset.values).length} ajuste(s) guardado(s)</p>
                        </div>
                        <div className="settings-custom-preset-actions">
                          <button id={`preset-custom-${index}`} className="system-secondary-button" type="button"
                            onClick={() => selectPreset(presetFromCustom(preset, index))} disabled={patchMutation.isPending}>
                            Aplicar {preset.name}
                          </button>
                          <button className="system-secondary-button settings-custom-preset-delete" type="button"
                            aria-label={`Eliminar preset ${preset.name}`} onClick={() => deleteSavedPreset(preset)}
                            disabled={patchMutation.isPending}>
                            <Trash2 aria-hidden="true" size={14} /> Eliminar
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : <p className="settings-custom-preset-empty">Todavía no guardaste presets personalizados.</p>}
            </div>
            {presetUndo && (
              <div className="settings-preset-undo" role="status">
                <span>El preset {presetUndo.label} sigue vigente.</span>
                <button className="system-secondary-button" type="button" onClick={undoPreset} disabled={!presetUndoAvailable}>
                  <Undo2 aria-hidden="true" size={14} /> Deshacer preset
                </button>
                {!presetUndoAvailable && presetUndo.version === version && (
                  <small>{dirty ? 'Guarda o descarta tus cambios antes de deshacer.' : 'No disponible mientras se aplica un cambio.'}</small>
                )}
                {!presetUndoAvailable && presetUndo.version !== version && (
                  <small>La versión cambió; ya no es seguro deshacer automáticamente.</small>
                )}
              </div>
            )}
          </section>

          <section className="system-section" aria-labelledby="settings-config-title">
            <div className="system-section-heading">
              <div>
                <p className="eyebrow"><SlidersHorizontal aria-hidden="true" size={13} /> Parámetros</p>
                <h2 id="settings-config-title">Configuración efectiva — versión {version}</h2>
                <p className="settings-summary">{editableCount} editables · {readonlyCount} solo lectura</p>
              </div>
              <button className="system-secondary-button" type="button" onClick={() => void refreshConfig()} disabled={configQuery.isFetching}>
                <RefreshCw aria-hidden="true" size={14} /> {configQuery.isFetching ? 'Actualizando…' : 'Actualizar'}
              </button>
            </div>

            {configQuery.isPending && <div className="system-state" role="status">Cargando ajustes…</div>}
            {configQuery.isError && <div className="system-state system-state-error" role="alert">
              <p>{configQuery.error instanceof Error ? configQuery.error.message : 'No se pudo cargar la configuración.'}</p>
              <button className="system-secondary-button" type="button" onClick={() => void configQuery.refetch()}><RefreshCw aria-hidden="true" size={14} /> Reintentar</button>
            </div>}

            {configQuery.isSuccess && <form onSubmit={saveDraft}>
              <div className="settings-toolbar" role="search" aria-label="Buscar y filtrar ajustes">
                <div className="settings-search">
                  <Search aria-hidden="true" size={15} />
                  <input type="search" aria-label="Buscar ajustes" placeholder="Buscar por nombre, clave o descripción…"
                    value={query} onChange={event => setQuery(event.currentTarget.value)} />
                  {query !== '' && <button className="settings-search-clear" type="button" aria-label="Limpiar búsqueda" onClick={() => setQuery('')}>
                    <X aria-hidden="true" size={14} />
                  </button>}
                </div>
                <div className="settings-filters" role="group" aria-label="Filtrar ajustes">
                  {FILTERS.map(option => (
                    <button key={option.id} type="button" className={`settings-filter${filter === option.id ? ' is-active' : ''}`}
                      aria-pressed={filter === option.id} onClick={() => setFilter(option.id)}>
                      {option.label}
                    </button>
                  ))}
                </div>
                <span className="settings-result-count" role="status">{visibleItems.length} de {items.length}</span>
                {filtersActive && (
                  <button className="settings-filter-reset" type="button" onClick={clearFilters}>
                    Limpiar filtros
                  </button>
                )}
              </div>

              {groups.map(group => (
                <div className="settings-group" key={group.id}>
                  <h3>
                    {group.label}
                    {group.readOnly && <span className="settings-group-flag"><LockKeyhole aria-hidden="true" size={11} /> Solo lectura</span>}
                  </h3>
                  <div className="settings-grid">
                    {group.items.map(item => {
                      const entry = catalogForItem(item);
                      const locked = isLocked(item);
                      const value = draft[item.key] ?? item.value;
                      const changed = Object.prototype.hasOwnProperty.call(draft, item.key) && item.value !== value;
                      const id = `config-${item.key}`;
                      const labelId = `${id}-label`;
                      const descriptionId = `${id}-description`;
                      const hintId = `${id}-hint`;
                      const reasonId = `${id}-reason`;
                      const errorId = `${id}-error`;
                      const fieldError = fieldErrors[item.key];
                      const describedBy = [descriptionId, entry.hint ? hintId : '', locked || item.pendingRestart ? reasonId : '', fieldError ? errorId : ''].filter(Boolean).join(' ');
                      return (
                        <div className={`settings-row${changed ? ' is-dirty' : ''}`} key={item.key}
                          role="group" aria-label={`Ajuste ${entry.label}`} aria-describedby={descriptionId}>
                          <div className="settings-row-head">
                            <label id={labelId} htmlFor={locked ? undefined : id} className="settings-label">{entry.label}</label>
                            {changed && <span className="settings-dirty">Sin guardar</span>}
                            <code className="settings-key" title={`Origen: ${sourceLabel(item.source)}`}>{item.key}</code>
                          </div>
                          <p id={descriptionId} className="settings-description">{entry.description}</p>
                          <div className="settings-control">
                            {locked
                              ? <ReadonlyConfigValue entry={entry} value={value} describedBy={describedBy} />
                              : <ConfigField id={id} entry={entry} value={value} disabled={patchMutation.isPending}
                                labelledBy={labelId} describedBy={describedBy} invalid={Boolean(fieldError)}
                                onChange={next => setDraftValue(item.key, next)}
                                onClear={() => clearDraftValue(item.key)} />}
                          </div>
                          <div className="settings-meta">
                            <SourceBadges item={item} />
                            {entry.hint && <span id={hintId} className="settings-hint">{entry.hint}</span>}
                            {(locked || item.pendingRestart) && (
                              <span id={reasonId} className="settings-lock-reason">{locked ? lockReason(item) : pendingRestartReason(item)}</span>
                            )}
                            {fieldError && <span id={errorId} className="settings-field-error">{fieldError}</span>}
                            {item.source === 'runtime' && (
                              <button className="settings-reset" type="button" onClick={() => resetItem(item)}
                                disabled={dirty || patchMutation.isPending || versionNotice !== null}
                                title={dirty ? 'Guarda o descarta tus cambios antes de restaurar.' : 'Elimina el override en memoria y vuelve al valor de entorno, tuning o predeterminado.'}
                                aria-label={`Restaurar ${entry.label} al valor efectivo`}>
                                <RotateCcw aria-hidden="true" size={12} /> Restaurar
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              {groups.length === 0 && (
                <div className="system-state settings-empty">
                  <p>No hay ajustes que coincidan con la búsqueda o el filtro.</p>
                  <button className="system-secondary-button" type="button" onClick={clearFilters}>Limpiar búsqueda y filtros</button>
                </div>
              )}

              <div className={`settings-save-bar${dirty ? ' is-dirty' : ''}`} role="region" aria-label="Cambios de configuración">
                <span className="settings-save-count" role="status">
                  {dirty
                    ? `${changes.length} cambio(s) sin guardar${restartChangeCount > 0 ? ` · ${restartChangeCount} requiere(n) reinicio para aplicar` : ''}`
                    : 'Sin cambios pendientes'}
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
          </section>

          <section className="system-section" aria-labelledby="settings-audit-title">
            <div className="system-section-heading">
              <div><p className="eyebrow"><Activity aria-hidden="true" size={13} /> Auditoría</p><h2 id="settings-audit-title">Cambios recientes</h2></div>
            </div>
            {auditQuery.isPending && <div className="system-state" role="status">Cargando auditoría…</div>}
            {auditQuery.isError && <p className="system-inline-error" role="alert">No se pudo cargar la auditoría.</p>}
            {auditQuery.isSuccess && (auditQuery.data?.items.length
              ? <ul className="settings-audit">
                {auditGroups.map(group => (
                  <li className="settings-audit-group" key={group.requestId}>
                    <div className="settings-audit-head">
                      <strong>{actorLabel(group.actorId)}</strong>
                      <time dateTime={group.timestamp} title={new Date(group.timestamp).toLocaleString('es-CL')}>{formatRelativeTime(group.timestamp)}</time>
                      <span className="settings-audit-count">{group.entries.length} cambio(s)</span>
                    </div>
                    <ul className="settings-audit-entries">
                      {group.entries.map((entry, index) => (
                        <li key={`${entry.key}-${index}`}>
                          <code>{entry.key}</code>
                          <span>{formatConfigValue(entryForKey(entry.key), entry.oldValue)} → {formatConfigValue(entryForKey(entry.key), entry.newValue)}</span>
                          <span className={`settings-audit-action${entry.action === 'reset' ? ' is-reset' : ''}`}>{entry.action === 'reset' ? 'Restaurado' : 'Cambio'}</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
              : <p className="system-help">Todavía no hay cambios registrados.</p>)}
          </section>

          {previewPreset && configQuery.data && (
            <PresetPreviewDialog preset={previewPreset} config={configQuery.data} draft={draft}
              pending={patchMutation.isPending} onCancel={closePresetPreview}
              onApply={confirmPresetPreview} />
          )}
        </>
      )}
    </section>
  );
}
