import type { ConfigItem, ConfigResponse, ConfigValue } from './api';
import { CONFIG_GROUPS, catalogFor, isLocked, type ConfigGroupId } from './configCatalog';

export type PresetId = 'natural' | 'agil' | 'personalizado';

export interface Preset {
  id: PresetId;
  label: string;
  description: string;
  values: Record<string, ConfigValue>;
}

/**
 * Presets tocan solo claves sin reinicio. "Personalizado" no fija valores:
 * representa cualquier combinación hecha a mano desde la tabla.
 */
export const PRESETS: Preset[] = [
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

/**
 * Solo se envían cambios reales sobre claves dinámicas y no anuladas por entorno.
 * process.env gana en el gateway, así que esas claves se omiten con aviso.
 */
export function updatesForPreset(preset: Preset, config: ConfigResponse) {
  return Object.entries(preset.values).flatMap(([key, value]) => {
    const item = config.items.find(candidate => candidate.key === key);
    if (!item || item.restartRequired || item.source === 'env' || item.value === value) return [];
    return [{ key, value }];
  });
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
    const group = catalogFor(item.key).group;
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
