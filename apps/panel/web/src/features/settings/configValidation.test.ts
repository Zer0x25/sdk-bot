import { describe, expect, it } from 'vitest';
import { validateConfigUpdates } from './configValidation';
import type { ConfigItem } from './api';

const item: ConfigItem = {
  key: 'GATEWAY_TEST', value: 2, source: 'default', restartRequired: false,
  min: 1, max: 10, integer: true
};

describe('validación previa de configuración', () => {
  it('usa límites e integridad en unidades canónicas', () => {
    for (const value of [0, 11, 2.5, Number.NaN]) {
      expect(validateConfigUpdates([item], [{ key: item.key, value }])[item.key]).toBeTruthy();
    }
    expect(validateConfigUpdates([item], [{ key: item.key, value: 10 }])).toEqual({});
  });

  it('valida opciones y tolera respuestas antiguas sin metadatos', () => {
    const choice: ConfigItem = { ...item, value: 'a', enum: ['a', 'b'] };
    expect(validateConfigUpdates([choice], [{ key: choice.key, value: 'c' }])[choice.key]).toBeTruthy();
    const old: ConfigItem = { key: 'GATEWAY_OLD', value: 1, source: 'default', restartRequired: false };
    expect(validateConfigUpdates([old], [{ key: old.key, value: 1.5 }])).toEqual({});
  });
});
