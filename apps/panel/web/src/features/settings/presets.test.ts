import { describe, expect, it } from 'vitest';
import type { ConfigItem, ConfigResponse } from './api';
import {
  PRESETS,
  combinePresetWithDraft,
  groupConfigItems,
  matchingPresetId,
  presetPreview,
  updatesForPreset
} from './presets';

function item(key: string, value: number | boolean | string, source: ConfigItem['source'] = 'tuning', restartRequired = false): ConfigItem {
  return { key, value, source, restartRequired };
}

function config(items: ConfigItem[]): ConfigResponse {
  return { items, configVersion: 1 };
}

describe('agrupación de la configuración', () => {
  it('places the typing TTL under presence, not under typing speed', () => {
    const groups = groupConfigItems([
      item('GATEWAY_TYPING_TTL_MS', 1),
      item('GATEWAY_TYPING_MS_PER_CHAR_MIN', 1),
      item('GATEWAY_READ_DELAY_MIN_MS', 1)
    ]);
    expect(groups.find(group => group.label === 'Presencia y mensajes')?.items.map(entry => entry.key))
      .toEqual(['GATEWAY_TYPING_TTL_MS']);
    expect(groups.find(group => group.label === 'Ritmo de respuesta')?.items.map(entry => entry.key))
      .toEqual(['GATEWAY_TYPING_MS_PER_CHAR_MIN', 'GATEWAY_READ_DELAY_MIN_MS']);
  });

  it('treats restart-required keys as editable groups (pending restart after save)', () => {
    const groups = groupConfigItems([
      item('GATEWAY_TTL_ENRICHMENT_MS', 1),
      item('STT_TIMEOUT_MS', 1, 'tuning', true),
      item('GATEWAY_PRELOAD_ENABLED', false, 'tuning', true)
    ]);
    expect(groups.find(group => group.label === 'Operación')?.items.map(entry => entry.key))
      .toEqual(['GATEWAY_TTL_ENRICHMENT_MS']);
    const audioGroup = groups.find(group => group.label === 'Audio y transcripción');
    expect(audioGroup?.items.map(entry => entry.key)).toEqual(['STT_TIMEOUT_MS']);
    expect(audioGroup?.readOnly).toBe(false);
    const advancedGroup = groups.find(group => group.label === 'Avanzado');
    expect(advancedGroup?.items.map(entry => entry.key)).toEqual(['GATEWAY_PRELOAD_ENABLED']);
    expect(advancedGroup?.readOnly).toBe(false);
  });
});

describe('preview y aplicación de presets', () => {
  const natural = PRESETS.find(preset => preset.id === 'natural')!;

  it('separa cambios, iguales, anulados por entorno y claves con reinicio', () => {
    const items = Object.entries(natural.values).map(([key, value]) => item(key, value));
    items.push(
      item('GATEWAY_AFK_PROB', 0),
      item('GATEWAY_AFK_MIN_MS', 180000),
      item('GATEWAY_BUSY_PROB', 0.1, 'env'),
      item('STT_TIMEOUT_MS', 120000, 'tuning', true),
      item('STT_MAX_SECONDS', 120, 'tuning', true),
      item('STT_MAX_UPLOAD_BYTES', 5242880, 'tuning', true)
    );
    const preview = presetPreview(natural, config(items));
    expect(preview.changes.map(change => change.key)).toEqual(['GATEWAY_AFK_PROB']);
    expect(preview.unchanged).toContain('GATEWAY_AFK_MIN_MS');
    expect(preview.unchanged).toContain('GATEWAY_NORMAL_SHORT_MAX_MS');
    expect(preview.omittedEnv).toEqual(['GATEWAY_BUSY_PROB']);
    expect(preview.omittedRestart).toEqual([]);
    expect(preview.missing).toEqual([]);
    expect(updatesForPreset(natural, config(items))).toEqual([{ key: 'GATEWAY_AFK_PROB', value: 0.05 }]);
  });

  it('marca como faltantes las claves que ya no existen en el API', () => {
    const preview = presetPreview(natural, config([item('GATEWAY_FUTURE_KEY', 1)]));
    expect(preview.missing).toContain('GATEWAY_AFK_PROB');
    expect(preview.changes).toEqual([]);
  });

  it('combina el borrador manual: en una clave compartida gana el valor del operador', () => {
    const preview = presetPreview(natural, config([
      item('GATEWAY_AFK_PROB', 0),
      item('GATEWAY_AFK_MIN_MS', 180000),
      item('GATEWAY_BUBBLE_MAX_CHARS', 220)
    ]));
    const items = [
      item('GATEWAY_AFK_PROB', 0),
      item('GATEWAY_AFK_MIN_MS', 180000),
      item('GATEWAY_BUBBLE_MAX_CHARS', 220)
    ];
    const combined = combinePresetWithDraft(preview, {
      GATEWAY_AFK_PROB: 0.5,
      GATEWAY_PRELOAD_SOURCE: 'brain'
    }, items);
    expect(combined).toEqual([{ key: 'GATEWAY_AFK_PROB', from: 0, to: 0.5 }]);
    expect(combined.some(change => change.key === 'GATEWAY_PRELOAD_SOURCE')).toBe(false);
  });

  it('ignora claves bloqueadas y valores iguales al efectivo al combinar', () => {
    const preview = presetPreview(natural, config([
      item('GATEWAY_AFK_PROB', 0.05),
      item('GATEWAY_AFK_MIN_MS', 180000),
      item('GATEWAY_BUBBLE_MAX_CHARS', 220)
    ]));
    const items = [
      item('GATEWAY_AFK_PROB', 0),
      item('GATEWAY_AFK_MIN_MS', 180000),
      item('GATEWAY_BUBBLE_MAX_CHARS', 220),
      item('STT_TIMEOUT_MS', 1, 'tuning', true),
      item('GATEWAY_BUSY_PROB', 0.1, 'env')
    ];
    // Las de reinicio sí combinan (editables, pendientes tras guardar); las
    // anuladas por entorno y los valores iguales al efectivo no.
    expect(combinePresetWithDraft(preview, {
      STT_TIMEOUT_MS: 2,
      GATEWAY_BUSY_PROB: 0.2,
      GATEWAY_AFK_MIN_MS: 180000,
      GATEWAY_BUBBLE_MAX_CHARS: 220
    }, items)).toEqual([{ key: 'STT_TIMEOUT_MS', from: 1, to: 2 }]);
  });
});

describe('estado activo derivado de los valores efectivos', () => {
  it('reconoce Natural y Ágil, e ignora valores anulados por entorno', () => {
    const natural = PRESETS.find(preset => preset.id === 'natural')!;
    const items = Object.entries(natural.values).map(([key, value]) => item(key, value));
    expect(matchingPresetId(items)).toBe('natural');
    expect(matchingPresetId(items.map(entry => entry.key === 'GATEWAY_BUSY_PROB'
      ? { ...entry, value: 0.9, source: 'env' }
      : entry))).toBe('natural');

    const agil = PRESETS.find(preset => preset.id === 'agil')!;
    const agilItems = Object.entries(agil.values).map(([key, value]) => item(key, value));
    expect(matchingPresetId(agilItems)).toBe('agil');
  });

  it('cae a personalizado si falta una clave o cambia un valor', () => {
    const natural = PRESETS.find(preset => preset.id === 'natural')!;
    const agil = PRESETS.find(preset => preset.id === 'agil')!;
    // Ágil reutiliza AFK/BUSY PROB = 0 y varias duraciones de Natural: no basta
    // con quitar una clave para salir de Natural. Cambiamos además un valor.
    const agilKeys = new Set(Object.keys(agil.values));
    const items = Object.entries(natural.values).filter(([key]) => !agilKeys.has(key))
      .map(([key, value]) => item(key, value));
    items[0].value = 0.99;
    expect(matchingPresetId(items)).toBe('personalizado');

    const changed = Object.entries(natural.values).map(([key, value]) =>
      item(key, key === 'GATEWAY_AFK_PROB' ? 0.99 : value));
    expect(matchingPresetId(changed)).toBe('personalizado');
    expect(matchingPresetId([])).toBe('personalizado');
  });
});