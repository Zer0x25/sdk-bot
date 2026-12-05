import { usePanelSession } from '../../app/usePanelSession';
import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, RefreshCw, Save, ShieldAlert, SlidersHorizontal, Undo2 } from 'lucide-react';
import { useDraftGuard } from '../../app/AppShell';
import { ConfigApiError, getConfig, getConfigAudit, patchConfig, type ConfigItem, type ConfigValue } from './api';
import { PRESETS, groupConfigItems, updatesForPreset, type PresetId } from './presets';

function ConfigField({ item, value, disabled, onChange, onClear }: {
  item: ConfigItem;
  value: ConfigValue;
  disabled: boolean;
  onChange: (value: ConfigValue) => void;
  onClear: () => void;
}) {
  const id = `config-${item.key}`;
  // Permite borrar el campo mientras se edita sin convertirlo en 0: mientras
  // está vacío no se propaga ningún valor y al perder el foco vuelve al efectivo.
  const [emptyNumber, setEmptyNumber] = useState(false);
  if (typeof item.value === 'boolean') {
    return (
      <input id={id} type="checkbox" checked={value === true} disabled={disabled}
        aria-label={item.key} onChange={event => onChange(event.currentTarget.checked)} />
    );
  }
  if (typeof item.value === 'number') {
    return (
      <input id={id} type="number" step="any" value={emptyNumber ? '' : String(value)} disabled={disabled}
        aria-label={item.key} onChange={event => {
          const raw = event.currentTarget.value;
          if (raw === '') { setEmptyNumber(true); onClear(); return; }
          setEmptyNumber(false);
          const parsed = Number(raw);
          onChange(Number.isFinite(parsed) ? parsed : 0);
        }} onBlur={() => setEmptyNumber(false)} />
    );
  }
  return (
    <input id={id} type="text" maxLength={512} value={String(value)} disabled={disabled}
      aria-label={item.key} onChange={event => onChange(event.currentTarget.value)} />
  );
}

type PatchVariables = {
  expectedVersion: number;
  updates: Array<{ key: string; value: ConfigValue }>;
  presetId?: PresetId;
};

export function SettingsPage() {
  const queryClient = useQueryClient();
  const setDraftGuard = useDraftGuard();
  const sessionQuery = usePanelSession();
  const canManage = sessionQuery.data?.actor.capabilities.includes('admin:write') === true;
  const configQuery = useQuery({
    queryKey: ['settings', 'config'],
    queryFn: ({ signal }) => getConfig(signal),
    enabled: canManage,
    staleTime: 5_000
  });
  const auditQuery = useQuery({
    queryKey: ['settings', 'audit'],
    queryFn: ({ signal }) => getConfigAudit(signal),
    enabled: canManage,
    staleTime: 5_000
  });

  const [draft, setDraft] = useState<Record<string, ConfigValue>>({});
  const [activePreset, setActivePreset] = useState<PresetId | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState(false);
  // La configuración cambió en el servidor (conflicto al guardar o al
  // actualizar). El borrador se conserva hasta que el usuario decida.
  const [versionNotice, setVersionNotice] = useState<'conflict' | 'refresh' | null>(null);

  const patchMutation = useMutation({
    mutationFn: ({ expectedVersion, updates }: PatchVariables) => patchConfig(expectedVersion, updates),
    onSuccess: async (result, variables) => {
      setDraft({});
      setVersionNotice(null);
      setActivePreset(variables.presetId ?? 'personalizado');
      queryClient.setQueryData(['settings', 'config'], result);
      await queryClient.invalidateQueries({ queryKey: ['settings', 'audit'] });
      const shadowed = result.envOverrides?.length
        ? ` Sin efecto por entorno: ${result.envOverrides.map(entry => entry.key).join(', ')}.`
        : '';
      setFeedback(`Se guardaron ${variables.updates.length} ajuste(s).${shadowed}`);
      setFeedbackError(false);
    },
    onError: async (error: unknown) => {
      // Un 409 no debe borrar el trabajo: conservamos el borrador y ofrecemos
      // reaplicarlo sobre la versión nueva o descartarlo explícitamente.
      if (error instanceof ConfigApiError && error.status === 409) {
        setVersionNotice('conflict');
        setFeedback(null);
        setFeedbackError(false);
        await queryClient.invalidateQueries({ queryKey: ['settings', 'config'] });
        return;
      }
      setFeedback(error instanceof Error ? error.message : 'No se pudo guardar la configuración.');
      setFeedbackError(true);
    }
  });

  const items = configQuery.data?.items ?? [];
  const version = configQuery.data?.configVersion ?? 0;
  const changes = Object.entries(draft).flatMap(([key, value]) => {
    const item = items.find(candidate => candidate.key === key);
    return item && item.value !== value ? [{ key, value }] : [];
  });
  const dirty = changes.length > 0;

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
    const item = items.find(candidate => candidate.key === key);
    setDraft(current => {
      const next = { ...current };
      // Si el usuario vuelve al valor efectivo, la clave deja de estar sucia.
      if (!item || item.value === value) delete next[key];
      else next[key] = value;
      return next;
    });
    setActivePreset('personalizado');
    setFeedback(null);
  }

  function clearDraftValue(key: string) {
    if (!Object.prototype.hasOwnProperty.call(draft, key)) return;
    setDraft(current => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    setActivePreset('personalizado');
    setFeedback(null);
  }

  function discardDraft() {
    setDraft({});
    setActivePreset(null);
    setVersionNotice(null);
    setFeedback('Cambios descartados.');
    setFeedbackError(false);
  }

  function reapplyDraft() {
    if (patchMutation.isPending || configQuery.isFetching || changes.length === 0) return;
    setVersionNotice(null);
    setFeedback(null);
    patchMutation.mutate({ expectedVersion: version, updates: changes });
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

  function applyPreset(id: PresetId) {
    const preset = PRESETS.find(candidate => candidate.id === id);
    if (!preset || !configQuery.data) return;
    if (id === 'personalizado') {
      setActivePreset('personalizado');
      setFeedback('Seleccionaste Personalizado. Edita las claves que necesites.');
      setFeedbackError(false);
      return;
    }
    const updates = updatesForPreset(preset, configQuery.data);
    if (updates.length === 0) {
      setActivePreset(id);
      setFeedback('Ese preset ya está aplicado.');
      setFeedbackError(false);
      return;
    }
    if (dirty && !window.confirm('Tienes cambios sin guardar. Al aplicar el preset se descartarán. ¿Continuar?')) {
      return;
    }
    setFeedback(null);
    setVersionNotice(null);
    patchMutation.mutate({ expectedVersion: version, updates, presetId: id });
  }

  function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changes.length === 0 || patchMutation.isPending || versionNotice !== null) return;
    setFeedback(null);
    patchMutation.mutate({ expectedVersion: version, updates: changes });
  }

  const sessionUnavailable = !sessionQuery.isPending && sessionQuery.isError;

  return (
    <section className="system-page settings-page" aria-labelledby="settings-title">
      <header className="system-header">
        <div>
          <p className="eyebrow"><SlidersHorizontal aria-hidden="true" size={14} /> Configuración en vivo</p>
          <h1 id="settings-title">Ajustes</h1>
          <p className="system-subtitle">Presets y tunables validados. Los cambios se aplican a trabajos nuevos sin reiniciar.</p>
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

          <section className="system-section" aria-labelledby="settings-presets-title">
            <div className="system-section-heading">
              <div><p className="eyebrow"><Activity aria-hidden="true" size={13} /> Perfiles</p><h2 id="settings-presets-title">Presets de comportamiento</h2></div>
            </div>
            <div className="settings-presets">
              {PRESETS.map(preset => (
                <button key={preset.id} type="button"
                  className={`system-maintenance-card settings-preset${activePreset === preset.id ? ' is-active' : ''}`}
                  onClick={() => applyPreset(preset.id)} disabled={patchMutation.isPending}>
                  <h3>{preset.label}</h3>
                  <p>{preset.description}</p>
                </button>
              ))}
            </div>
          </section>

          <section className="system-section" aria-labelledby="settings-config-title">
            <div className="system-section-heading">
              <div><p className="eyebrow"><SlidersHorizontal aria-hidden="true" size={13} /> Parámetros</p><h2 id="settings-config-title">Configuración efectiva — versión {version}</h2></div>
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
              {groupConfigItems(items).map(group => (
                <div className="settings-group" key={group.label}>
                  <h3>{group.label}</h3>
                  <div className="settings-grid">
                    {group.items.map(item => {
                      const locked = item.restartRequired || item.source === 'env';
                      const value = draft[item.key] ?? item.value;
                      const changed = Object.prototype.hasOwnProperty.call(draft, item.key) && item.value !== value;
                      return (
                        <label className="settings-row" key={item.key} htmlFor={`config-${item.key}`}>
                          <span className="settings-key">
                            {item.key}
                            {changed && <span className="settings-dirty" role="img" aria-label="Cambio sin guardar" title="Cambio sin guardar">●</span>}
                          </span>
                          <ConfigField item={item} value={value} disabled={locked || patchMutation.isPending}
                            onChange={next => setDraftValue(item.key, next)}
                            onClear={() => clearDraftValue(item.key)} />
                          <span className="settings-meta">
                            <code>{item.source}</code>
                            {item.restartRequired && <span className="settings-flag">Requiere reinicio</span>}
                            {item.source === 'env' && <span className="settings-flag">Anulado por entorno</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
              <div className={`settings-save-bar${dirty ? ' is-dirty' : ''}`} role="region" aria-label="Cambios de configuración">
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
          </section>

          <section className="system-section" aria-labelledby="settings-audit-title">
            <div className="system-section-heading">
              <div><p className="eyebrow"><Activity aria-hidden="true" size={13} /> Auditoría</p><h2 id="settings-audit-title">Cambios recientes</h2></div>
            </div>
            {auditQuery.isPending && <div className="system-state" role="status">Cargando auditoría…</div>}
            {auditQuery.isError && <p className="system-inline-error" role="alert">No se pudo cargar la auditoría.</p>}
            {auditQuery.isSuccess && (auditQuery.data?.items.length
              ? <ul className="settings-audit">
                {auditQuery.data.items.slice().reverse().slice(0, 30).map((entry, index) => (
                  <li key={`${entry.requestId}-${index}`}>
                    <code>{entry.key}</code>
                    <span>{String(entry.oldValue)} → {String(entry.newValue)}</span>
                    <time>{new Date(entry.timestamp).toLocaleString('es-CL')}</time>
                  </li>
                ))}
              </ul>
              : <p className="system-help">Todavía no hay cambios registrados.</p>)}
          </section>
        </>
      )}
    </section>
  );
}
