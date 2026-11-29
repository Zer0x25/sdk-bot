import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, RefreshCw, Save, ShieldAlert, SlidersHorizontal } from 'lucide-react';
import { getSession } from '../inbox/api';
import { ConfigApiError, getConfig, getConfigAudit, patchConfig, type ConfigItem, type ConfigValue } from './api';
import { PRESETS, groupConfigItems, updatesForPreset, type PresetId } from './presets';

function ConfigField({ item, value, disabled, onChange }: {
  item: ConfigItem;
  value: ConfigValue;
  disabled: boolean;
  onChange: (value: ConfigValue) => void;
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
          if (raw === '') { setEmptyNumber(true); return; }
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

export function SettingsPage() {
  const queryClient = useQueryClient();
  const sessionQuery = useQuery({
    queryKey: ['settings', 'session'],
    queryFn: ({ signal }) => getSession(signal),
    staleTime: 30_000
  });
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

  const patchMutation = useMutation({
    mutationFn: ({ expectedVersion, updates }: { expectedVersion: number; updates: Array<{ key: string; value: ConfigValue }> }) =>
      patchConfig(expectedVersion, updates),
    onSuccess: async (result, variables) => {
      setDraft({});
      queryClient.setQueryData(['settings', 'config'], result);
      await queryClient.invalidateQueries({ queryKey: ['settings', 'audit'] });
      const shadowed = result.envOverrides?.length
        ? ` Sin efecto por entorno: ${result.envOverrides.map(entry => entry.key).join(', ')}.`
        : '';
      setFeedback(`Se guardaron ${variables.updates.length} ajuste(s).${shadowed}`);
      setFeedbackError(false);
    },
    onError: async (error: unknown) => {
      setFeedback(error instanceof Error ? error.message : 'No se pudo guardar la configuración.');
      setFeedbackError(true);
      if (error instanceof ConfigApiError && error.status === 409) {
        setDraft({});
        await queryClient.invalidateQueries({ queryKey: ['settings', 'config'] });
      }
    }
  });

  const items = configQuery.data?.items ?? [];
  const version = configQuery.data?.configVersion ?? 0;
  const changes = Object.entries(draft).flatMap(([key, value]) => {
    const item = items.find(candidate => candidate.key === key);
    return item && item.value !== value ? [{ key, value }] : [];
  });

  function applyPreset(id: PresetId) {
    const preset = PRESETS.find(candidate => candidate.id === id);
    if (!preset || !configQuery.data) return;
    setActivePreset(id);
    if (id === 'personalizado') {
      setFeedback('Seleccionaste Personalizado. Edita las claves que necesites.');
      setFeedbackError(false);
      return;
    }
    const updates = updatesForPreset(preset, configQuery.data);
    if (updates.length === 0) {
      setFeedback('Ese preset ya está aplicado.');
      setFeedbackError(false);
      return;
    }
    patchMutation.mutate({ expectedVersion: version, updates });
  }

  function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changes.length === 0) return;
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
              <button className="system-secondary-button" type="button" onClick={() => void configQuery.refetch()} disabled={configQuery.isFetching}>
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
                      return (
                        <label className="settings-row" key={item.key} htmlFor={`config-${item.key}`}>
                          <span className="settings-key">{item.key}</span>
                          <ConfigField item={item} value={value} disabled={locked || patchMutation.isPending}
                            onChange={next => { setDraft(current => ({ ...current, [item.key]: next })); setActivePreset('personalizado'); }} />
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
              <div className="system-card-actions">
                <button className="system-primary-button" type="submit" disabled={changes.length === 0 || patchMutation.isPending}>
                  <Save aria-hidden="true" size={14} /> {patchMutation.isPending ? 'Guardando…' : `Guardar ${changes.length} cambio(s)`}
                </button>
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
