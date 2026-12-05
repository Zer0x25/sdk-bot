import { useEffect, useRef, useState } from 'react';
import { ArrowRight, LockKeyhole, X } from 'lucide-react';
import type { ConfigItem, ConfigResponse, ConfigValue } from './api';
import { catalogFor, catalogForItem, formatConfigValue, type ConfigCatalogEntry } from './configCatalog';
import {
  combinePresetWithDraft,
  presetPreview,
  type Preset,
  type PresetDiffEntry
} from './presets';

type DraftMode = 'combine' | 'discard';

interface PresetPreviewDialogProps {
  preset: Preset;
  config: ConfigResponse;
  draft: Record<string, ConfigValue>;
  pending: boolean;
  onCancel: () => void;
  onApply: (updates: Array<{ key: string; value: ConfigValue }>) => void;
}

function applyableDraft(draft: Record<string, ConfigValue>, items: ConfigItem[]) {
  const byKey = new Map(items.map(item => [item.key, item]));
  return Object.entries(draft).flatMap(([key, value]) => {
    const item = byKey.get(key);
    if (!item || item.restartRequired || item.source === 'env' || item.value === value) return [];
    return [{ key, from: item.value, to: value }];
  });
}

function DiffRow({ change, manual, presetValue, entry }: {
  change: PresetDiffEntry;
  manual: boolean;
  presetValue?: ConfigValue;
  entry: ConfigCatalogEntry;
}) {
  const overridden = manual && presetValue !== undefined && presetValue !== change.to;
  return (
    <li className="settings-preset-row">
      <div className="settings-preset-row-main">
        <strong>{entry.label}</strong>
        <code>{change.key}</code>
      </div>
      <span className="settings-preset-values">
        <span>{formatConfigValue(entry, change.from)}</span>
        <ArrowRight aria-hidden="true" size={13} />
        <strong>{formatConfigValue(entry, change.to)}</strong>
      </span>
      {manual && <span className="settings-preset-badge">Manual</span>}
      {overridden && (
        <p className="settings-preset-note">
          El preset proponía {formatConfigValue(entry, presetValue)}; se conserva tu valor sin guardar.
        </p>
      )}
    </li>
  );
}

export function PresetPreviewDialog({ preset, config, draft, pending, onCancel, onApply }: PresetPreviewDialogProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [mode, setMode] = useState<DraftMode>('combine');
  const preview = presetPreview(preset, config);
  const draftChanges = applyableDraft(draft, config.items);
  const hasDraft = draftChanges.length > 0;
  const combined = combinePresetWithDraft(preview, draft, config.items);
  const updates = hasDraft && mode === 'combine' ? combined : preview.changes;
  const draftKeys = new Set(draftChanges.map(change => change.key));
  const presetByKey = new Map(preview.changes.map(change => [change.key, change]));
  const configByKey = new Map(config.items.map(item => [item.key, item]));
  const entryFor = (key: string) => {
    const item = configByKey.get(key);
    return item ? catalogForItem(item) : catalogFor(key);
  };
  const omittedEnv = preview.omittedEnv.map(key => ({ key, entry: entryFor(key) }));
  const omittedRestart = preview.omittedRestart.map(key => ({ key, entry: entryFor(key) }));

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const titleId = 'preset-preview-title';
  const descriptionId = 'preset-preview-description';

  return (
    <div className="system-modal-back" onClick={event => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <section className="settings-preset-modal" role="dialog" aria-modal="true"
        aria-labelledby={titleId} aria-describedby={descriptionId}>
        <div className="settings-preset-heading">
          <div>
            <p className="eyebrow">Vista previa</p>
            <h2 id={titleId}>Preset {preset.label}</h2>
          </div>
          <button ref={closeRef} className="system-icon-button" type="button"
            aria-label="Cerrar vista previa" onClick={onCancel}>
            <X aria-hidden="true" size={17} />
          </button>
        </div>

        <p id={descriptionId}>Revisa los cambios antes de aplicarlos. Se aplican a trabajos nuevos y se pierden al reiniciar el Gateway.</p>

        {preview.changes.length > 0 ? (
          <section className="settings-preset-section" aria-labelledby="preset-changes-title">
            <h3 id="preset-changes-title">Cambios que se enviarán ({updates.length})</h3>
            <ul className="settings-preset-list">
              {updates.map(change => (
                <DiffRow key={change.key} change={change}
                  entry={entryFor(change.key)}
                  manual={hasDraft && mode === 'combine' && draftKeys.has(change.key)}
                  presetValue={presetByKey.get(change.key)?.to} />
              ))}
            </ul>
            {preview.unchanged.length > 0 && (
              <p className="settings-preset-summary">
                {preview.unchanged.length} ajuste(s) ya coinciden con el preset y no se enviarán.
              </p>
            )}
          </section>
        ) : (
          <p className="settings-preset-empty" role="status">
            El preset ya está aplicado. No hay cambios que enviar.
          </p>
        )}

        {hasDraft && (
          <fieldset className="settings-preset-mode">
            <legend>Tienes {draftChanges.length} cambio(s) sin guardar. ¿Cómo continuamos?</legend>
            <label>
              <input type="radio" name="preset-draft-mode" value="combine"
                checked={mode === 'combine'} onChange={() => setMode('combine')} />
              <span>
                <strong>Combinar</strong>
                <small>Mantén tus cambios manuales; el preset completa el resto. Si coinciden en una clave, gana tu valor.</small>
              </span>
            </label>
            <label>
              <input type="radio" name="preset-draft-mode" value="discard"
                checked={mode === 'discard'} onChange={() => setMode('discard')} />
              <span>
                <strong>Descartar mis cambios</strong>
                <small>Se perderán tus {draftChanges.length} cambio(s) sin guardar y se aplicarán los valores del preset.</small>
              </span>
            </label>
          </fieldset>
        )}

        {omittedEnv.length > 0 && (
          <section className="settings-preset-section" aria-labelledby="preset-env-title">
            <h3 id="preset-env-title">Anulados por entorno ({omittedEnv.length})</h3>
            <p>El entorno del Gateway tiene prioridad. Estos valores no se enviarán.</p>
            <ul className="settings-preset-omissions">
              {omittedEnv.map(({ key, entry }) => (
                <li key={key}><span>{entry.label}</span><code>{key}</code></li>
              ))}
            </ul>
          </section>
        )}

        {omittedRestart.length > 0 && (
          <section className="settings-preset-section" aria-labelledby="preset-restart-title">
            <h3 id="preset-restart-title">
              <LockKeyhole aria-hidden="true" size={12} /> Requieren reinicio ({omittedRestart.length})
            </h3>
            <p>No se pueden cambiar en vivo; el preset no los enviará.</p>
            <ul className="settings-preset-omissions">
              {omittedRestart.map(({ key, entry }) => (
                <li key={key}><span>{entry.label}</span><code>{key}</code></li>
              ))}
            </ul>
          </section>
        )}

        {preview.missing.length > 0 && (
          <section className="settings-preset-section" aria-labelledby="preset-missing-title">
            <h3 id="preset-missing-title">No disponibles en esta versión ({preview.missing.length})</h3>
            <ul className="settings-preset-omissions">
              {preview.missing.map(key => <li key={key}><code>{key}</code></li>)}
            </ul>
          </section>
        )}

        <div className="settings-preset-actions">
          <span className="settings-preset-count" role="status">
            {updates.length === 0 ? 'Sin cambios que aplicar' : `${updates.length} ajuste(s) por aplicar`}
          </span>
          <button className="system-secondary-button" type="button" onClick={onCancel}>Cancelar</button>
          <button className="system-primary-button" type="button" disabled={updates.length === 0 || pending}
            onClick={() => onApply(updates.map(change => ({ key: change.key, value: change.to })))}>
            {pending ? 'Aplicando…' : hasDraft
              ? (mode === 'combine' ? 'Combinar y aplicar' : 'Descartar y aplicar')
              : 'Aplicar preset'}
          </button>
        </div>
      </section>
    </div>
  );
}
