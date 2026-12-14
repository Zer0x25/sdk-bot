// Pure formatters, parsers and types for the System page.
// Extracted from SystemPage.tsx so they can be unit-tested in isolation;
// behaviour is byte-for-byte identical to the previous inline helpers.

import type { SystemComponent } from './api';

export type RecordValue = Record<string, unknown>;
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface SystemLogLine {
  id: number;
  level: LogLevel;
  time: string;
  date: string | null;
  category: string;
  message: string;
}

export type FactoryStep = 'closed' | 'reading' | 'writing' | 'submitting' | 'uncertain';

export const MAX_COMMAND_LENGTH = 4000;
export const MAX_LOG_LINES = 800;
export const MAX_DOCUMENT_BASE64_LENGTH = 8_000_000;
export const MAX_TERMINAL_ENTRIES = 30;
export const MAX_COMMAND_HISTORY = 50;
export const QUICK_COMMAND_KEYS = ['estado', 'listas', 'contactos', 'pausar', 'reanudar'];

function formatLocalTimestamp(timestamp: Date) {
  return {
    time: timestamp.toLocaleTimeString('es-CL', { hour12: false }),
    date: timestamp.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' })
  };
}

function parseBrainUtcTimestamp(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:,(\d+))?$/.exec(value);
  if (!match) return null;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction = ''] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const millisecond = Number(fraction.padEnd(3, '0').slice(0, 3));
  const timestamp = new Date(Date.UTC(year, month - 1, day, hour, minute, second, millisecond));
  if (timestamp.getUTCFullYear() !== year || timestamp.getUTCMonth() !== month - 1
    || timestamp.getUTCDate() !== day || timestamp.getUTCHours() !== hour
    || timestamp.getUTCMinutes() !== minute || timestamp.getUTCSeconds() !== second) return null;
  return timestamp;
}

export function asRecord(value: unknown): RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as RecordValue : {};
}

export function textValue(value: unknown, fallback = '—') {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

export function numberValue(value: unknown, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function formatBytes(value: unknown) {
  const bytes = numberValue(value);
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatUptime(value: unknown) {
  const total = Math.max(0, Math.floor(numberValue(value)));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return days ? `${days} d ${hours} h` : hours ? `${hours} h ${minutes} min` : `${minutes} min`;
}

// Edad de un elemento encolado (ISO 8601), al estilo del panel legacy:
// minutos bajo una hora, horas a partir de ahí; valores inválidos o futuros → «—».
export function formatAge(value: unknown, now = Date.now()) {
  if (typeof value !== 'string' || !value) return '—';
  const ms = now - Date.parse(value);
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const minutes = Math.floor(ms / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`;
}

export function formatLog(value: unknown, component: SystemComponent, id: number): SystemLogLine | null {
  if (typeof value !== 'string') return null;
  let message = value.trimEnd();
  let time = '';
  let date: string | null = null;
  let category = '';
  let level: LogLevel = 'info';

  if (component === 'gateway' && message.startsWith('{')) {
    try {
      const parsed = asRecord(JSON.parse(message));
      const numericLevel = numberValue(parsed.level);
      level = numericLevel >= 50 ? 'error' : numericLevel >= 40 ? 'warn' : numericLevel >= 30 ? 'info' : 'debug';
      const timestamp = numberValue(parsed.time, Date.now());
      ({ time, date } = formatLocalTimestamp(new Date(timestamp)));
      category = typeof parsed.cat === 'string' ? parsed.cat : '';
      message = typeof parsed.msg === 'string' ? parsed.msg : message;
    } catch {
      // Unstructured lines stay visible as plain text.
    }
  } else {
    const match = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:,\d+)?)\s+(\w+)\s+(?:\[([^\]]+)\]\s+)?(.*)$/.exec(message);
    if (match) {
      const brainTimestamp = component === 'brain' ? parseBrainUtcTimestamp(match[1]) : null;
      if (brainTimestamp) ({ time, date } = formatLocalTimestamp(brainTimestamp));
      else time = match[1].slice(11);
      const rawLevel = match[2].toLowerCase();
      level = rawLevel === 'critical' || rawLevel === 'error' ? 'error'
        : rawLevel === 'warn' || rawLevel === 'warning' ? 'warn'
          : rawLevel === 'debug' ? 'debug' : 'info';
      category = match[3] || '';
      message = match[4];
    }
  }

  return { id, level, time, date, category, message };
}

export function levelAccepted(level: LogLevel, filter: string) {
  if (filter === 'all') return true;
  if (filter === 'error') return level === 'error';
  const rank = { debug: 0, info: 1, warn: 2, error: 3 };
  return rank[level] >= rank[filter as keyof typeof rank];
}