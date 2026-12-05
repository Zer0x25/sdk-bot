import type { ConfigItem, ConfigValue } from './api';

/** Validación previa orientativa; el gateway vuelve a validar toda la operación. */
export function validateConfigUpdates(
  items: ConfigItem[],
  updates: Array<{ key: string; value: ConfigValue }>
): Record<string, string> {
  const byKey = new Map(items.map(item => [item.key, item]));
  const errors: Record<string, string> = {};
  for (const { key, value } of updates) {
    const item = byKey.get(key);
    if (!item) continue;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) errors[key] = 'Introduce un número válido.';
      else if (typeof item.min === 'number' && value < item.min) errors[key] = 'Valor por debajo del mínimo.';
      else if (typeof item.max === 'number' && value > item.max) errors[key] = 'Valor por encima del máximo.';
      else if (item.integer === true && !Number.isSafeInteger(value)) errors[key] = 'Debe ser un número entero.';
    }
    if (Array.isArray(item.enum) && typeof value === 'string' && !item.enum.includes(value)) {
      errors[key] = 'La opción no está permitida.';
    }
  }
  const proposed = new Map(updates.map(update => [update.key, update.value]));
  for (const item of items) {
    if (!item.atMostKey || (!proposed.has(item.key) && !proposed.has(item.atMostKey))) continue;
    const other = byKey.get(item.atMostKey);
    if (!other) continue;
    const min = item.source === 'env' ? item.value : proposed.get(item.key) ?? item.value;
    const max = other.source === 'env' ? other.value : proposed.get(other.key) ?? other.value;
    if (typeof min === 'number' && typeof max === 'number' && min > max) {
      errors[item.key] = 'El mínimo no puede superar el máximo.';
      errors[other.key] = 'El mínimo no puede superar el máximo.';
    }
  }
  return errors;
}
