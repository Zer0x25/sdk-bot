import type { ConfigItem, ConfigResponse, ConfigValue } from './api';
import { CONFIG_GROUPS, catalogForItem, isLocked, type ConfigGroupId } from './configCatalog';

export type PresetId = 'natural' | 'agil' | 'personalizado';
export type PresetSelectionId = Exclude<PresetId, 'personalizado'>;

export interface Preset {
  id: string;
  label: string;
  description: string;
  values: Record<string, ConfigValue>;
}

interface BuiltinPreset extends Preset {
  id: PresetId;
}

/**
 * Presets tocan solo claves editables (las anuladas por entorno quedan fuera).
 * Las restartRequired se incluyen: quedan guardadas y pendientes de reinicio.
 * "Personalizado" no fija valores: representa cualquier combinación manual.
 */
export const PRESETS: BuiltinPreset[] = [
  {
    id: 'natural',
    label: 'Natural',
    description: 'Ritmo equilibrado: pausas y globos similares a una conversación humana.',
    values: {
      GATEWAY_AFK_PROB: 0.05,
      GATEWAY_AFK_MIN_MS: 180000,
      GATEWAY_AFK_MAX_MS: 240000,
      GATEWAY_BUSY_PROB: 0.12,
      GATEWAY_BUSY_MIN_MS: 60000,
      GATEWAY_BUSY_MAX_MS: 120000,
      GATEWAY_NORMAL_SHORT_MIN_MS: 5000,
      GATEWAY_NORMAL_SHORT_MAX_MS: 7000,
      GATEWAY_NORMAL_SHORT_MAX_LEN: 20,
      GATEWAY_NORMAL_LONG_MIN_MS: 7500,
      GATEWAY_NORMAL_LONG_MAX_MS: 12000,
      GATEWAY_BUBBLE_MAX_CHARS: 220,
      GATEWAY_PAUSE_BETWEEN_BUBBLES_MIN_MS: 1000,
      GATEWAY_PAUSE_BETWEEN_BUBBLES_MAX_MS: 2200,
      GATEWAY_READ_DELAY_MIN_MS: 1000,
      GATEWAY_READ_DELAY_MAX_MS: 3000,
      GATEWAY_READ_DELAY_JITTER_MS: 600,
      GATEWAY_TYPING_MS_PER_CHAR_MIN: 100,
      GATEWAY_TYPING_MS_PER_CHAR_MAX: 135,
      GATEWAY_TYPING_MIN_MS: 1500,
      GATEWAY_TYPING_MAX_MS: 16000,
      GATEWAY_TYPING_JITTER_MS: 1000
    }
  },
  {
    id: 'agil',
    label: 'Ágil',
    description: 'Respuestas más rápidas, sin distracciones AFK ni pausas largas.',
    values: {
      GATEWAY_AFK_PROB: 0,
      GATEWAY_BUSY_PROB: 0,
      GATEWAY_NORMAL_SHORT_MIN_MS: 1000,
      GATEWAY_NORMAL_SHORT_MAX_MS: 2500,
      GATEWAY_NORMAL_SHORT_MAX_LEN: 30,
      GATEWAY_NORMAL_LONG_MIN_MS: 3000,
      GATEWAY_NORMAL_LONG_MAX_MS: 6000,
      GATEWAY_BUBBLE_MAX_CHARS: 320,
      GATEWAY_PAUSE_BETWEEN_BUBBLES_MIN_MS: 300,
      GATEWAY_PAUSE_BETWEEN_BUBBLES_MAX_MS: 800,
      GATEWAY_READ_DELAY_MIN_MS: 200,
      GATEWAY_READ_DELAY_MAX_MS: 700,
      GATEWAY_READ_DELAY_JITTER_MS: 200,
      GATEWAY_TYPING_MS_PER_CHAR_MIN: 25,
      GATEWAY_TYPING_MS_PER_CHAR_MAX: 50,
      GATEWAY_TYPING_MIN_MS: 300,
      GATEWAY_TYPING_MAX_MS: 6000,
      GATEWAY_TYPING_JITTER_MS: 300
    }
  },
  { id: 'personalizado', label: 'Personalizado', description: 'Ajusta cada clave por separado.', values: {} }
];

export interface PresetDiffEntry {
  key: string;
  from: ConfigValue;
  to: ConfigValue;
}

export interface PresetPreview {
  changes: PresetDiffEntry[];
  unchanged: string[];
  omittedEnv: string[];
  omittedRestart: string[];
  missing: string[];
}

function itemMap(items: ConfigItem[]) {
  return new Map(items.map(item => [item.key, item]));
}

/**
 * Separa lo que el preset cambiaría de lo que no puede tocar. El entorno
 * siempre gana; las claves con reinicio se aplican y quedan pendientes de
 * reiniciar (omittedRestart se conserva en el contrato del preview).
 */
export function presetPreview(preset: Preset, config: ConfigResponse): PresetPreview {
  const preview: PresetPreview = { changes: [], unchanged: [], omittedEnv: [], omittedRestart: [], missing: [] };
  const items = itemMap(config.items);
  for (const [key, to] of Object.entries(preset.values)) {
    const item = items.get(key);
    if (!item) { preview.missing.push(key); continue; }
    if (item.source === 'env') { preview.omittedEnv.push(key); continue; }
    if (item.value === to) {
      // El estado activo del preset ignora valores anulados por entorno: si no
      // se pueden escribir, no cuentan. Aquí `env` ya salió en la rama previa.
      preview.unchanged.push(key);
      continue;
    }
    preview.changes.push({ key, from: item.value, to });
  }
  return preview;
}

/**
 * Actualizaciones reales del preset, listas para PATCH. No incluye claves ya
 * iguales ni anuladas por entorno; las de reinicio quedan pendientes de aplicar.
 */
export function updatesForPreset(preset: Preset, config: ConfigResponse) {
  return presetPreview(preset, config).changes.map(change => ({ key: change.key, value: change.to }));
}

/**
 * Combina el preset con el borrador local. En una clave compartida gana el
 * valor manual. Las claves bloqueadas o sin cambio respecto al valor efectivo
 * no se añaden.
 */
export function combinePresetWithDraft(
  preview: PresetPreview,
  draft: Record<string, ConfigValue>,
  items: ConfigItem[]
): PresetDiffEntry[] {
  const byKey = itemMap(items);
  const merged = new Map<string, ConfigValue>();
  for (const change of preview.changes) merged.set(change.key, change.to);
  for (const [key, value] of Object.entries(draft)) {
    const item = byKey.get(key);
    if (!item || isLocked(item) || item.value === value) continue;
    merged.set(key, value);
  }
  return [...merged].flatMap(([key, to]) => {
    const item = byKey.get(key);
    if (!item || item.value === to) return [];
    return [{ key, from: item.value, to }];
  });
}

/** Preset activo según los valores efectivos, nunca según el último clic. */
export function matchingPresetId(items: ConfigItem[]): PresetId {
  const byKey = itemMap(items);
  for (const preset of PRESETS) {
    if (preset.id === 'personalizado') continue;
    const considered = Object.entries(preset.values).filter(([key]) => {
      const item = byKey.get(key);
      return item !== undefined && !isLocked(item) && item.source !== 'env';
    });
    if (considered.length > 0 && considered.every(([key, value]) => byKey.get(key)?.value === value)) {
      return preset.id;
    }
  }
  return 'personalizado';
}

export interface ConfigGroup {
  id: ConfigGroupId;
  label: string;
  items: ConfigResponse['items'];
  readOnly: boolean;
}

export function groupConfigItems(items: ConfigResponse['items']): ConfigGroup[] {
  const buckets = new Map<ConfigGroupId, ConfigItem[]>();
  for (const item of items) {
    const group = catalogForItem(item).group;
    const bucket = buckets.get(group) ?? [];
    bucket.push(item);
    buckets.set(group, bucket);
  }
  return CONFIG_GROUPS.flatMap(definition => {
    const matching = buckets.get(definition.id) ?? [];
    if (matching.length === 0) return [];
    return [{
      id: definition.id,
      label: definition.label,
      items: matching,
      readOnly: matching.every(isLocked)
    }];
  });
}
