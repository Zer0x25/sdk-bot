import type { ConfigValue } from './api';

export const MAX_CUSTOM_PRESETS = 3;
export const CUSTOM_PRESETS_STORAGE_KEY = 'sdkbot.settings.custom-presets.v1';
const MAX_PRESET_NAME_LENGTH = 40;
const BUILTIN_NAMES = ['Natural', 'Ágil', 'Personalizado'];

export interface CustomPreset {
  name: string;
  values: Record<string, ConfigValue>;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function normalizedName(name: string): string {
  return name.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
}

function isConfigValue(value: unknown): value is ConfigValue {
  return typeof value === 'string' || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value));
}

function sanitizePreset(value: unknown): CustomPreset | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.name !== 'string' || record.name.trim().length === 0
    || record.name.trim().length > MAX_PRESET_NAME_LENGTH
    || !record.values || typeof record.values !== 'object' || Array.isArray(record.values)) return null;

  const values: Record<string, ConfigValue> = {};
  for (const [key, configValue] of Object.entries(record.values as Record<string, unknown>)) {
    if (/^(GATEWAY|STT)_[A-Z0-9_]+$/.test(key) && isConfigValue(configValue)) {
      values[key] = configValue;
    }
  }
  if (Object.keys(values).length === 0) return null;
  return { name: record.name.trim(), values };
}

export function loadCustomPresets(storage: StorageLike | null = browserStorage()): CustomPreset[] {
  if (!storage) return [];
  try {
    const stored = storage.getItem(CUSTOM_PRESETS_STORAGE_KEY);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    const presets: CustomPreset[] = [];
    const names = new Set(BUILTIN_NAMES.map(normalizedName));
    for (const candidate of parsed) {
      const preset = sanitizePreset(candidate);
      if (!preset || names.has(normalizedName(preset.name))) continue;
      names.add(normalizedName(preset.name));
      presets.push(preset);
      if (presets.length === MAX_CUSTOM_PRESETS) break;
    }
    return presets;
  } catch {
    return [];
  }
}

export function validateCustomPresetName(name: string, presets: CustomPreset[]): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Escribe un nombre para el preset.';
  if (trimmed.length > MAX_PRESET_NAME_LENGTH) return `El nombre no puede superar ${MAX_PRESET_NAME_LENGTH} caracteres.`;
  const normalized = normalizedName(trimmed);
  const duplicated = BUILTIN_NAMES.some(builtin => normalizedName(builtin) === normalized)
    || presets.some(preset => normalizedName(preset.name) === normalized);
  return duplicated ? 'Ya existe un preset con ese nombre.' : null;
}

export type SaveCustomPresetResult =
  | { ok: true; presets: CustomPreset[] }
  | { ok: false; error: string };

export function saveCustomPreset(
  name: string,
  values: Record<string, ConfigValue>,
  current: CustomPreset[],
  storage: StorageLike | null = browserStorage()
): SaveCustomPresetResult {
  const nameError = validateCustomPresetName(name, current);
  if (nameError) return { ok: false, error: nameError };
  if (current.length >= MAX_CUSTOM_PRESETS) {
    return { ok: false, error: `Puedes guardar hasta ${MAX_CUSTOM_PRESETS} presets personalizados.` };
  }
  const safeValues = Object.fromEntries(Object.entries(values)
    .filter(([key, value]) => /^(GATEWAY|STT)_[A-Z0-9_]+$/.test(key) && isConfigValue(value)));
  if (Object.keys(safeValues).length === 0) {
    return { ok: false, error: 'No hay ajustes editables para guardar.' };
  }
  const presets = [...current, { name: name.trim(), values: safeValues }];
  if (!storage) return { ok: false, error: 'No se pudo acceder al almacenamiento local del navegador.' };
  try {
    storage.setItem(CUSTOM_PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    return { ok: false, error: 'No se pudo guardar el preset en este navegador.' };
  }
  return { ok: true, presets };
}

export function deleteCustomPreset(
  name: string,
  current: CustomPreset[],
  storage: StorageLike | null = browserStorage()
): CustomPreset[] | null {
  const presets = current.filter(preset => preset.name !== name);
  if (presets.length === current.length || !storage) return null;
  try {
    if (presets.length === 0) storage.setItem(CUSTOM_PRESETS_STORAGE_KEY, JSON.stringify([]));
    else storage.setItem(CUSTOM_PRESETS_STORAGE_KEY, JSON.stringify(presets));
    return presets;
  } catch {
    return null;
  }
}
