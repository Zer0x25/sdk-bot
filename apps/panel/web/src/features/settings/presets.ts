import type { ConfigItem, ConfigResponse, ConfigValue } from './api';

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
  label: string;
  items: ConfigResponse['items'];
}

const GROUPS: Array<{ label: string; match: (item: ConfigItem) => boolean }> = [
  // El TTL de tecleo es presencia, no velocidad de tecleo: va antes del patrón genérico.
  { label: 'Presencia y mensajes', match: item => /^(GATEWAY_PRESENCE_|GATEWAY_BUFFER_|GATEWAY_TYPING_TTL_)/.test(item.key) },
  { label: 'Ritmo de respuesta', match: item => /^(GATEWAY_(AFK|BUSY|NORMAL)_|GATEWAY_TYPING_|GATEWAY_READ_|GATEWAY_BUBBLE_|GATEWAY_PAUSE_)/.test(item.key) },
  { label: 'Operación', match: item => /^(GATEWAY_(ADMIN_|SAVE_|BROADCAST_|PROFILES_|BRAIN_|TTL_)|GATEWAY_AI_)/.test(item.key) },
  // Ninguna clave dinámica debe acabar en el grupo de reinicio por caer en el fallback.
  { label: 'Otros ajustes dinámicos', match: item => !item.restartRequired },
  { label: 'Requieren reinicio', match: () => true }
];

export function groupConfigItems(items: ConfigResponse['items']): ConfigGroup[] {
  const used = new Set<string>();
  const groups = GROUPS.map(group => {
    const matching = items.filter(item => !used.has(item.key) && group.match(item));
    for (const item of matching) used.add(item.key);
    return { label: group.label, items: matching };
  });
  return groups.filter(group => group.items.length > 0);
}
