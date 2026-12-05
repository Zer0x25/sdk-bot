import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_CATALOG,
  CONFIG_GROUPS,
  catalogFor,
  catalogForItem,
  defaultByteUnit,
  defaultDurationUnit,
  formatBytes,
  formatConfigValue,
  formatDurationMs,
  fromDisplayValue,
  sourceLabel,
  toDisplayValue
} from './configCatalog';

// El cwd de vitest varía entre la raíz del repo, apps/panel y apps/panel/web.
const registryCandidates = [
  resolve(process.cwd(), 'apps/gateway/services/configRegistry.js'),
  resolve(process.cwd(), '../gateway/services/configRegistry.js'),
  resolve(process.cwd(), '../../gateway/services/configRegistry.js')
];
const registryPath = registryCandidates.find(existsSync);
if (!registryPath) throw new Error(`No se encontró configRegistry.js (probé: ${registryCandidates.join(', ')})`);
const registrySource = readFileSync(registryPath, 'utf8');
const registryKeys = [...registrySource.matchAll(/key: '((?:GATEWAY|STT)_[A-Z0-9_]+)'/g)]
  .map(match => match[1]);

describe('catálogo de ajustes', () => {
  it('prefiere metadatos de la API y conserva fallback compatible', () => {
    const item = { key: 'GATEWAY_AFK_PROB', value: 0.05, source: 'default' as const, restartRequired: false };
    expect(catalogForItem({ ...item, label: 'Etiqueta del servidor', group: 'audio' }).label).toBe('Etiqueta del servidor');
    expect(catalogForItem({ ...item, group: 'audio' }).group).toBe('audio');
    expect(catalogForItem(item)).toEqual(catalogFor(item.key));
  });

  it('mantiene el fallback sincronizado con los metadatos del gateway', () => {
    const catalog = JSON.parse(readFileSync(resolve(registryPath!, '../../../../packages/contracts/config-catalog.json'), 'utf8'));
    expect(catalog).toEqual(CONFIG_CATALOG);
  });
  it('cubre exactamente todas las claves de la lista blanca del gateway', () => {
    expect(registryKeys).toHaveLength(48);
    expect(Object.keys(CONFIG_CATALOG).sort()).toEqual([...registryKeys].sort());
  });

  it('tiene etiquetas únicas, descripción y un grupo válido para cada clave', () => {
    const labels = Object.values(CONFIG_CATALOG).map(entry => entry.label);
    expect(new Set(labels).size).toBe(labels.length);
    const validGroups = new Set(CONFIG_GROUPS.map(group => group.id));
    for (const entry of Object.values(CONFIG_CATALOG)) {
      expect(entry.label.trim()).not.toBe('');
      expect(entry.description.trim()).not.toBe('');
      expect(validGroups.has(entry.group)).toBe(true);
    }
  });

  it('cae a la clave técnica si el API agrega una clave futura', () => {
    const entry = catalogFor('GATEWAY_FUTURE_KEY');
    expect(entry.label).toBe('GATEWAY_FUTURE_KEY');
    expect(entry.group).toBe('other');
    expect(entry.kind).toBe('text');
  });

  it('expone etiquetas legibles para el origen', () => {
    expect(sourceLabel('runtime')).toBe('En vivo (temporal)');
    expect(sourceLabel('env')).toBe('Entorno');
  });
});

describe('formato humano de valores', () => {
  it('muestra porcentajes sobre 100 y duraciones con su unidad', () => {
    expect(formatConfigValue(CONFIG_CATALOG.GATEWAY_AFK_PROB, 0.03)).toBe('3 %');
    expect(formatConfigValue(CONFIG_CATALOG.GATEWAY_AFK_PROB, 0.125)).toBe('12,5 %');
    expect(formatConfigValue(CONFIG_CATALOG.GATEWAY_AFK_MIN_MS, 180000)).toBe('3 min');
    expect(formatConfigValue(CONFIG_CATALOG.GATEWAY_AFK_MIN_MS, 140000)).toBe('2 min 20 s');
    expect(formatConfigValue(CONFIG_CATALOG.GATEWAY_AFK_MIN_MS, 86400000)).toBe('24 h');
  });

  it('formatea bytes binarios, segundos y booleanos', () => {
    expect(formatBytes(5242880)).toBe('5 MiB');
    expect(formatConfigValue(CONFIG_CATALOG.STT_MAX_UPLOAD_BYTES, 1024)).toBe('1 KiB');
    expect(formatConfigValue(CONFIG_CATALOG.STT_MAX_SECONDS, 120)).toBe('120 s');
    expect(formatConfigValue(CONFIG_CATALOG.GATEWAY_PRELOAD_ENABLED, true)).toBe('Activado');
    expect(formatConfigValue(CONFIG_CATALOG.GATEWAY_PRELOAD_SOURCE, 'baileys')).toBe('Baileys');
  });

  it('elige unidades de edición razonables y convierte al valor canónico', () => {
    expect(defaultDurationUnit(5000)).toBe('s');
    expect(defaultDurationUnit(180000)).toBe('min');
    expect(defaultDurationUnit(86400000)).toBe('h');
    expect(toDisplayValue(180000, 60000)).toBe('3');
    expect(fromDisplayValue('3', 60000)).toBe(180000);
    expect(fromDisplayValue('', 60000)).toBeNull();
    expect(defaultByteUnit(5242880)).toBe('MiB');
    expect(toDisplayValue(5242880, 1024 * 1024)).toBe('5');
  });

  it('mantiene el formato de duraciones pequeñas', () => {
    expect(formatDurationMs(0)).toBe('0 ms');
    expect(formatDurationMs(600)).toBe('600 ms');
    expect(formatDurationMs(1500)).toBe('1,5 s');
  });
});
