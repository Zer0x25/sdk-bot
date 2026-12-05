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

  it('keeps dynamic enrichment out of the restart-required groups', () => {
    const groups = groupConfigItems([
      item('GATEWAY_TTL_ENRICHMENT_MS'),
      item('STT_TIMEOUT_MS', true),
      item('GATEWAY_PRELOAD_ENABLED', true)
    ]);
    expect(groups.find(group => group.label === 'Operación')?.items.map(entry => entry.key))
      .toEqual(['GATEWAY_TTL_ENRICHMENT_MS']);
    const audioGroup = groups.find(group => group.label === 'Audio y transcripción');
    expect(audioGroup?.items.map(entry => entry.key)).toEqual(['STT_TIMEOUT_MS']);
    expect(audioGroup?.readOnly).toBe(true);
    const advancedGroup = groups.find(group => group.label === 'Avanzado');
    expect(advancedGroup?.items.map(entry => entry.key)).toEqual(['GATEWAY_PRELOAD_ENABLED']);
    expect(advancedGroup?.readOnly).toBe(true);
  });
});
