import { describe, expect, it } from 'vitest';
import {
  CUSTOM_PRESETS_STORAGE_KEY,
  deleteCustomPreset,
  loadCustomPresets,
  MAX_CUSTOM_PRESETS,
  saveCustomPreset,
  validateCustomPresetName,
  type CustomPreset
} from './customPresets';
import type { ConfigValue } from './api';

class MemoryStorage {
  private values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const value: Record<string, ConfigValue> = { GATEWAY_AFK_PROB: 0.25, GATEWAY_PRELOAD_ENABLED: true };

describe('presets personalizados locales', () => {
  it('guarda y vuelve a cargar los valores desde el almacenamiento local', () => {
    const storage = new MemoryStorage();
    const result = saveCustomPreset('Mi ritmo', value, [], storage);
    expect(result.ok).toBe(true);
    expect(storage.getItem(CUSTOM_PRESETS_STORAGE_KEY)).toContain('"Mi ritmo"');
    expect(loadCustomPresets(storage)).toEqual([{ name: 'Mi ritmo', values: value }]);
  });

  it('valida nombres vacíos y duplicados, sin distinguir mayúsculas ni acentos', () => {
    const presets: CustomPreset[] = [{ name: 'Rápido', values: value }];
    expect(validateCustomPresetName('   ', presets)).toBe('Escribe un nombre para el preset.');
    expect(validateCustomPresetName('rapido', presets)).toBe('Ya existe un preset con ese nombre.');
    expect(validateCustomPresetName('natural', presets)).toBe('Ya existe un preset con ese nombre.');
  });

  it('limita el guardado a tres presets y permite eliminar para liberar un espacio', () => {
    const storage = new MemoryStorage();
    let presets: CustomPreset[] = [];
    for (let index = 1; index <= MAX_CUSTOM_PRESETS; index += 1) {
      const result = saveCustomPreset(`Preset ${index}`, value, presets, storage);
      expect(result.ok).toBe(true);
      if (result.ok) presets = result.presets;
    }

    const capped = saveCustomPreset('Cuarto', value, presets, storage);
    expect(capped).toEqual({ ok: false, error: 'Puedes guardar hasta 3 presets personalizados.' });

    const remaining = deleteCustomPreset('Preset 2', presets, storage);
    expect(remaining?.map(preset => preset.name)).toEqual(['Preset 1', 'Preset 3']);
    expect(loadCustomPresets(storage)).toEqual(remaining);
  });
});
