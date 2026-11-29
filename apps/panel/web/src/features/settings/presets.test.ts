import { describe, expect, it } from 'vitest';
import type { ConfigItem } from './api';
import { groupConfigItems } from './presets';

function item(key: string, restartRequired = false): ConfigItem {
  return { key, value: 1, source: restartRequired ? 'default' : 'tuning', restartRequired };
}

describe('agrupación de la configuración', () => {
  it('places the typing TTL under presence, not under typing speed', () => {
    const groups = groupConfigItems([
      item('GATEWAY_TYPING_TTL_MS'),
      item('GATEWAY_TYPING_MS_PER_CHAR_MIN'),
      item('GATEWAY_READ_DELAY_MIN_MS')
    ]);
    expect(groups.find(group => group.label === 'Presencia y mensajes')?.items.map(entry => entry.key))
      .toEqual(['GATEWAY_TYPING_TTL_MS']);
    expect(groups.find(group => group.label === 'Ritmo de respuesta')?.items.map(entry => entry.key))
      .toEqual(['GATEWAY_TYPING_MS_PER_CHAR_MIN', 'GATEWAY_READ_DELAY_MIN_MS']);
  });

  it('keeps dynamic enrichment out of the restart-required group', () => {
    const groups = groupConfigItems([
      item('GATEWAY_TTL_ENRICHMENT_MS'),
      item('STT_TIMEOUT_MS', true),
      item('GATEWAY_PRELOAD_ENABLED', true)
    ]);
    expect(groups.find(group => group.label === 'Operación')?.items.map(entry => entry.key))
      .toEqual(['GATEWAY_TTL_ENRICHMENT_MS']);
    const restartGroup = groups.find(group => group.label === 'Requieren reinicio');
    expect(restartGroup?.items.map(entry => entry.key)).toEqual(['STT_TIMEOUT_MS', 'GATEWAY_PRELOAD_ENABLED']);
    expect(restartGroup?.items.every(entry => entry.restartRequired)).toBe(true);
  });
});
