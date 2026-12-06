// Pure types, filters and helpers for the Settings page.
// Extracted from SettingsPage.tsx; behaviour is unchanged.
import type { ConfigItem, ConfigValue } from './api';
import { isLocked } from './configCatalog';

export type PatchVariables =
  | {
    kind: 'manual';
    expectedVersion: number;
    updates: Array<{ key: string; value: ConfigValue }>;
  }
  | {
    kind: 'preset';
    expectedVersion: number;
    updates: Array<{ key: string; value: ConfigValue }>;
    presetLabel: string;
    restore: Array<{ key: string; value: ConfigValue }>;
  }
  | {
    kind: 'undo';
    expectedVersion: number;
    updates: Array<{ key: string; value: ConfigValue }>;
    presetLabel: string;
  }
  | {
    kind: 'reset';
    expectedVersion: number;
    updates: [];
    resetKeys: string[];
  };

export interface PresetUndo {
  label: string;
  restore: Array<{ key: string; value: ConfigValue }>;
  version: number;
}

export type FilterId = 'all' | 'editable' | 'readonly' | 'changed' | 'env';

export const FILTERS: Array<{ id: FilterId; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'editable', label: 'Editables' },
  { id: 'readonly', label: 'Solo lectura' },
  { id: 'changed', label: 'Con cambios' },
  { id: 'env', label: 'Anulados' }
];

export function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function formatRelativeTime(timestamp: string): string {
  const then = new Date(timestamp).getTime();
  if (!Number.isFinite(then)) return timestamp;
  const seconds = Math.round((then - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['year', 31_536_000], ['month', 2_592_000], ['day', 86_400],
    ['hour', 3_600], ['minute', 60], ['second', 1]
  ];
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size || unit === 'second') return formatter.format(Math.round(seconds / size), unit);
  }
  return timestamp;
}

export function matchesFilter(item: ConfigItem, filter: FilterId, draft: Record<string, ConfigValue>): boolean {
  if (filter === 'all') return true;
  if (filter === 'editable') return !isLocked(item);
  if (filter === 'readonly') return isLocked(item);
  if (filter === 'env') return item.source === 'env';
  return Object.prototype.hasOwnProperty.call(draft, item.key) && draft[item.key] !== item.value;
}