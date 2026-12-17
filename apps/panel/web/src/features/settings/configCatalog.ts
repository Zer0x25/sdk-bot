import type { ConfigItem, ConfigSource, ConfigValue } from './api';

export type ConfigKind =
  | 'duration'
  | 'percent'
  | 'integer'
  | 'bytes'
  | 'boolean'
  | 'enum'
  | 'text'
  | 'ms_per_char'
  | 'seconds';

export type ConfigGroupId = 'conversation' | 'presence' | 'operation' | 'audio' | 'advanced' | 'other';

export interface ConfigCatalogEntry {
  label: string;
  description: string;
  group: ConfigGroupId;
  kind: ConfigKind;
  /** Unidad fija para tipos simples (caracteres, por minuto, etc.). */
  unit?: string;
  /** Matiz operativo que conviene mostrar junto al campo. */
  hint?: string;
  options?: Array<{ value: string; label: string }>;
}

export interface ConfigGroupDefinition {
  id: ConfigGroupId;
  label: string;
}

export const CONFIG_GROUPS: ConfigGroupDefinition[] = [
  { id: 'conversation', label: 'Ritmo de respuesta' },
  { id: 'presence', label: 'Presencia y mensajes' },
  { id: 'operation', label: 'Operación' },
  { id: 'audio', label: 'Audio y transcripción' },
  { id: 'advanced', label: 'Avanzado' },
  { id: 'other', label: 'Otros ajustes' }
];

const sourceLabels: Record<ConfigSource, string> = {
  tuning: 'Tuning',
  runtime: 'En vivo (temporal)',
  env: 'Entorno',
  default: 'Predeterminado'
};

export function sourceLabel(source: ConfigSource): string {
  return sourceLabels[source];
}

/**
 * Catálogo de presentación de las 54 claves de `configRegistry.js`.
 * Los valores siguen siendo los canónicos del API (fracción, ms, bytes);
 * este catálogo solo describe cómo mostrarlos y editarlos.
 */
export const CONFIG_CATALOG: Record<string, ConfigCatalogEntry> = {
  GATEWAY_AFK_PROB: {
    label: 'Probabilidad de pausa AFK',
    description: 'Probabilidad de simular que el operador está ausente antes de responder.',
    group: 'conversation',
    kind: 'percent',
    hint: 'Porcentaje de 0 a 100.'
  },
  GATEWAY_AFK_MIN_MS: {
    label: 'Pausa AFK mínima',
    description: 'Duración mínima cuando se simula una pausa AFK.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_AFK_MAX_MS: {
    label: 'Pausa AFK máxima',
    description: 'Duración máxima cuando se simula una pausa AFK.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_BUSY_PROB: {
    label: 'Probabilidad de pausa por ocupado',
    description: 'Probabilidad de simular que el operador está ocupado antes de responder.',
    group: 'conversation',
    kind: 'percent',
    hint: 'Porcentaje de 0 a 100.'
  },
  GATEWAY_BUSY_MIN_MS: {
    label: 'Pausa por ocupado mínima',
    description: 'Duración mínima cuando se simula una pausa por estar ocupado.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_BUSY_MAX_MS: {
    label: 'Pausa por ocupado máxima',
    description: 'Duración máxima cuando se simula una pausa por estar ocupado.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_NORMAL_SHORT_MIN_MS: {
    label: 'Espera mínima para mensajes cortos',
    description: 'Tiempo mínimo de espera antes de responder a un mensaje corto.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_NORMAL_SHORT_MAX_MS: {
    label: 'Espera máxima para mensajes cortos',
    description: 'Tiempo máximo de espera antes de responder a un mensaje corto.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_NORMAL_SHORT_MAX_LEN: {
    label: 'Longitud máxima de un mensaje corto',
    description: 'Cantidad de caracteres a partir de la cual un mensaje deja de considerarse corto.',
    group: 'conversation',
    kind: 'integer',
    unit: 'caracteres'
  },
  GATEWAY_NORMAL_LONG_MIN_MS: {
    label: 'Espera mínima para mensajes largos',
    description: 'Tiempo mínimo de espera antes de responder a un mensaje largo.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_NORMAL_LONG_MAX_MS: {
    label: 'Espera máxima para mensajes largos',
    description: 'Tiempo máximo de espera antes de responder a un mensaje largo.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_BUBBLE_MAX_CHARS: {
    label: 'Tamaño máximo de cada globo',
    description: 'Cantidad máxima de caracteres que se envían en un mismo globo de texto.',
    group: 'conversation',
    kind: 'integer',
    unit: 'caracteres'
  },
  GATEWAY_PAUSE_BETWEEN_BUBBLES_MIN_MS: {
    label: 'Pausa mínima entre globos',
    description: 'Tiempo mínimo que se espera entre dos globos de una misma respuesta.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_PAUSE_BETWEEN_BUBBLES_MAX_MS: {
    label: 'Pausa máxima entre globos',
    description: 'Tiempo máximo que se espera entre dos globos de una misma respuesta.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_READ_DELAY_MIN_MS: {
    label: 'Retardo de lectura mínimo',
    description: 'Tiempo mínimo que se muestra el mensaje como leído antes de responder.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_READ_DELAY_MAX_MS: {
    label: 'Retardo de lectura máximo',
    description: 'Tiempo máximo que se muestra el mensaje como leído antes de responder.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_READ_DELAY_JITTER_MS: {
    label: 'Variación del retardo de lectura',
    description: 'Margen aleatorio que se suma al retardo de lectura.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_TYPING_MS_PER_CHAR_MIN: {
    label: 'Velocidad de tecleo mínima',
    description: 'Milisegundos por carácter en el extremo más rápido del tecleo simulado.',
    group: 'conversation',
    kind: 'ms_per_char'
  },
  GATEWAY_TYPING_MS_PER_CHAR_MAX: {
    label: 'Velocidad de tecleo máxima',
    description: 'Milisegundos por carácter en el extremo más lento del tecleo simulado.',
    group: 'conversation',
    kind: 'ms_per_char'
  },
  GATEWAY_TYPING_MIN_MS: {
    label: 'Duración mínima del tecleo',
    description: 'Tiempo mínimo que se muestra el estado «escribiendo».',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_TYPING_MAX_MS: {
    label: 'Duración máxima del tecleo',
    description: 'Tiempo máximo que se muestra el estado «escribiendo».',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_TYPING_JITTER_MS: {
    label: 'Variación del tecleo',
    description: 'Margen aleatorio que se suma a la duración del tecleo.',
    group: 'conversation',
    kind: 'duration'
  },
  GATEWAY_TYPING_TTL_MS: {
    label: 'Duración del estado «escribiendo»',
    description: 'Tiempo que se conserva una presencia de tecleo antes de limpiarla.',
    group: 'presence',
    kind: 'duration'
  },
  GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS: {
    label: 'Frecuencia de limpieza de presencias',
    description: 'Cada cuánto se revisan las presencias antiguas para liberar memoria.',
    group: 'presence',
    kind: 'duration',
    hint: 'Mínimo 1 segundo.'
  },
  GATEWAY_PRESENCE_MAX_AGE_MS: {
    label: 'Antigüedad máxima de una presencia',
    description: 'Edad a partir de la cual una presencia se considera obsoleta.',
    group: 'presence',
    kind: 'duration'
  },
  GATEWAY_BUFFER_MAX_AGE_MS: {
    label: 'Antigüedad máxima de un buffer de mensajes',
    description: 'Tiempo máximo que se agrupan mensajes antes de procesar el lote.',
    group: 'presence',
    kind: 'duration'
  },
  GATEWAY_PRESENCE_TRACK_MAX: {
    label: 'Cupo de seguimientos /seguir',
    description: 'Máximo de contactos con seguimiento de presencia simultáneos.',
    group: 'presence',
    kind: 'integer'
  },
  GATEWAY_PRESENCE_TRACK_DIGEST_MS: {
    label: 'Periodo del informe /seguir',
    description: 'Cada cuánto se envía el informe de seguimiento al self-chat.',
    group: 'presence',
    kind: 'duration'
  },
  GATEWAY_PRESENCE_TRACK_TTL_MS: {
    label: 'Caducidad de un seguimiento sin actividad',
    description: 'Tiempo sin eventos tras el cual un seguimiento expira solo.',
    group: 'presence',
    kind: 'duration'
  },
  GATEWAY_PRESENCE_TRACK_SUB_REFRESH_MS: {
    label: 'Renovación de suscripción de presencia',
    description: 'Cada cuánto se re-emite presenceSubscribe para los seguidos.',
    group: 'presence',
    kind: 'duration'
  },
  GATEWAY_PRESENCE_TRACK_DRAFT_GAP_MS: {
    label: 'Umbral de borrador abandonado',
    description: 'Ráfaga de teclado sin mensaje posterior tras este lapso cuenta como borrador (heurística).',
    group: 'presence',
    kind: 'duration'
  },
  GATEWAY_PRESENCE_TRACK_BURSTS_TAIL: {
    label: 'Memoria de ráfagas por seguimiento',
    description: 'Cantidad máxima de ráfagas recordadas por contacto seguido.',
    group: 'presence',
    kind: 'integer'
  },
  GATEWAY_ADMIN_CMD_MAX_PER_MIN: {
    label: 'Comandos de administración por minuto',
    description: 'Límite de comandos administrativos aceptados por minuto.',
    group: 'operation',
    kind: 'integer',
    unit: 'por minuto'
  },
  GATEWAY_SAVE_DELAY_MS: {
    label: 'Retardo de guardado en disco',
    description: 'Tiempo que se agrupan cambios de contactos y ajustes antes de escribir.',
    group: 'operation',
    kind: 'duration'
  },
  GATEWAY_TTL_ENRICHMENT_MS: {
    label: 'Refresco de foto y bio de contactos',
    description: 'Cada cuánto se vuelven a consultar la foto y la biografía de un contacto.',
    group: 'operation',
    kind: 'duration'
  },
  GATEWAY_PROFILES_CACHE_TTL_MS: {
    label: 'Caché de perfiles del Brain',
    description: 'Tiempo que se mantienen en caché los perfiles del Brain.',
    group: 'operation',
    kind: 'duration'
  },
  GATEWAY_BRAIN_ALERT_THROTTLE_MS: {
    label: 'Throttle de alertas de Brain caído',
    description: 'Tiempo mínimo entre alertas cuando el Brain no responde.',
    group: 'operation',
    kind: 'duration'
  },
  GATEWAY_BROADCAST_CONFIRMATION_TTL_MS: {
    label: 'Ventana para confirmar un broadcast',
    description: 'Tiempo que hay para confirmar el envío de un broadcast.',
    group: 'operation',
    kind: 'duration'
  },
  STT_TIMEOUT_MS: {
    label: 'Timeout de transcripción',
    description: 'Tiempo máximo que se espera la transcripción de un audio.',
    group: 'audio',
    kind: 'duration'
  },
  STT_MAX_SECONDS: {
    label: 'Duración máxima de audio',
    description: 'Duración máxima de un audio que se acepta para transcribir.',
    group: 'audio',
    kind: 'seconds'
  },
  STT_MAX_UPLOAD_BYTES: {
    label: 'Tamaño máximo de subida',
    description: 'Tamaño máximo del audio que se envía al servicio de transcripción.',
    group: 'audio',
    kind: 'bytes'
  },
  GATEWAY_AI_MAX_CONCURRENCY: {
    label: 'Llamadas simultáneas a la IA',
    description: 'Cantidad máxima de trabajos de IA que pueden ejecutarse a la vez.',
    group: 'advanced',
    kind: 'integer',
    unit: 'llamadas'
  },
  GATEWAY_PRELOAD_ENABLED: {
    label: 'Precarga de historial al escribir',
    description: 'Precarga mensajes recientes para que el modelo responda con más contexto.',
    group: 'advanced',
    kind: 'boolean'
  },
  GATEWAY_PRELOAD_TTL_MS: {
    label: 'Duración de la precarga',
    description: 'Tiempo que se conserva el historial precargado en memoria.',
    group: 'advanced',
    kind: 'duration'
  },
  GATEWAY_PRELOAD_ONLY_DIRECT: {
    label: 'Precargar solo chats 1 a 1',
    description: 'Limita la precarga a conversaciones directas, sin grupos.',
    group: 'advanced',
    kind: 'boolean'
  },
  GATEWAY_PRELOAD_SOURCE: {
    label: 'Fuente de la precarga',
    description: 'Origen de los mensajes que se usan para precargar el historial.',
    group: 'advanced',
    kind: 'enum',
    options: [{ value: 'baileys', label: 'Baileys' }, { value: 'brain', label: 'Brain' }]
  },
  GATEWAY_PRELOAD_MAX_MESSAGES: {
    label: 'Mensajes máximos precargados',
    description: 'Cantidad total de mensajes que se precargan como máximo.',
    group: 'advanced',
    kind: 'integer',
    unit: 'mensajes'
  },
  GATEWAY_PRELOAD_MAX_TOKENS: {
    label: 'Tokens máximos precargados',
    description: 'Límite de tokens del historial precargado.',
    group: 'advanced',
    kind: 'integer',
    unit: 'tokens',
    hint: '0 significa sin límite.'
  },
  GATEWAY_PRELOAD_MAX_PER_CHAT: {
    label: 'Mensajes por chat en RAM',
    description: 'Cantidad máxima de mensajes precargados que se conservan por chat.',
    group: 'advanced',
    kind: 'integer',
    unit: 'mensajes'
  },
  GATEWAY_PRELOAD_CHAT_TTL_MS: {
    label: 'TTL del historial por chat',
    description: 'Tiempo que se conserva en memoria el historial de cada chat.',
    group: 'advanced',
    kind: 'duration'
  },
  GATEWAY_PRELOAD_CLEANUP_MS: {
    label: 'Frecuencia de limpieza de precarga',
    description: 'Cada cuánto se elimina el historial precargado que ya venció.',
    group: 'advanced',
    kind: 'duration'
  },
  GATEWAY_QR_TTL_MS: {
    label: 'Vigencia del QR',
    description: 'Tiempo que permanece válido un código QR de vinculación.',
    group: 'advanced',
    kind: 'duration'
  },
  GATEWAY_PAIRING_CODE_TTL_MS: {
    label: 'Vigencia del código de enlace',
    description: 'Tiempo que permanece válido el código manual de vinculación.',
    group: 'advanced',
    kind: 'duration'
  },
  GATEWAY_PAIRING_CODE_TIMEOUT_MS: {
    label: 'Tiempo máximo para pedir el código',
    description: 'Tiempo máximo de espera para solicitar un código de enlace.',
    group: 'advanced',
    kind: 'duration'
  }
};

const FALLBACK_ENTRY: ConfigCatalogEntry = {
  label: '',
  description: 'Ajuste sin descripción disponible en este panel.',
  group: 'other',
  kind: 'text'
};

export function catalogFor(key: string): ConfigCatalogEntry {
  return CONFIG_CATALOG[key] ?? { ...FALLBACK_ENTRY, label: key };
}

export function catalogForItem(item: ConfigItem): ConfigCatalogEntry {
  const fallback = catalogFor(item.key);
  return {
    label: item.label ?? fallback.label,
    description: item.description ?? fallback.description,
    group: item.group ?? fallback.group,
    kind: item.kind ?? fallback.kind,
    unit: item.unit ?? fallback.unit,
    hint: item.hint ?? fallback.hint,
    options: item.options ?? fallback.options
  };
}

export function isLocked(item: ConfigItem): boolean {
  // Solo el entorno bloquea la edición en caliente: gana sobre cualquier
  // override guardado. Las claves restartRequired son editables: se guardan
  // y quedan pendingRestart hasta reiniciar el Gateway.
  return item.source === 'env';
}

export function lockReason(item: ConfigItem): string {
  if (item.source === 'env') {
    return 'El entorno anula este valor (semilla de arranque). Para cambiarlo, quita o ajusta la variable en el entorno del despliegue, guarda aquí el valor deseado y reinicia el Gateway.';
  }
  return '';
}

export function pendingRestartReason(item: ConfigItem): string {
  return item.pendingRestart
    ? 'Guardado, pero aún no aplica: el proceso actual sigue con el valor anterior hasta reiniciar el Gateway.'
    : '';
}

// ---------------------------------------------------------------------------
// Unidades y formato
// ---------------------------------------------------------------------------

export type DurationUnit = 'ms' | 's' | 'min' | 'h';
export type ByteUnit = 'B' | 'KiB' | 'MiB';

export interface UnitOption<T extends string> {
  value: T;
  label: string;
  factor: number;
}

export const DURATION_UNITS: Array<UnitOption<DurationUnit>> = [
  { value: 'ms', label: 'ms', factor: 1 },
  { value: 's', label: 's', factor: 1000 },
  { value: 'min', label: 'min', factor: 60_000 },
  { value: 'h', label: 'h', factor: 3_600_000 }
];

export const BYTE_UNITS: Array<UnitOption<ByteUnit>> = [
  { value: 'B', label: 'B', factor: 1 },
  { value: 'KiB', label: 'KiB', factor: 1024 },
  { value: 'MiB', label: 'MiB', factor: 1024 * 1024 }
];

const displayNumberFormatter = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });

function displayNumber(value: number): string {
  return displayNumberFormatter.format(value);
}

function inputNumber(value: number): string {
  return String(Number(value.toFixed(4)));
}

export function defaultDurationUnit(ms: number): DurationUnit {
  if (ms >= 3_600_000) return 'h';
  if (ms >= 60_000) return 'min';
  if (ms >= 1000) return 's';
  return 'ms';
}

export function defaultByteUnit(bytes: number): ByteUnit {
  if (bytes >= 1024 * 1024) return 'MiB';
  if (bytes >= 1024) return 'KiB';
  return 'B';
}

export function toDisplayValue(canonical: number, factor: number): string {
  return inputNumber(canonical / factor);
}

export function fromDisplayValue(raw: string, factor: number): number | null {
  if (raw.trim() === '') return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed * factor);
}

export function formatDurationMs(ms: number): string {
  const value = Math.max(0, Math.round(ms));
  if (value === 0) return '0 ms';
  if (value >= 3_600_000) {
    const hours = Math.floor(value / 3_600_000);
    const minutes = Math.floor((value % 3_600_000) / 60_000);
    return `${displayNumber(hours)} h${minutes ? ` ${displayNumber(minutes)} min` : ''}`;
  }
  if (value >= 60_000) {
    const minutes = Math.floor(value / 60_000);
    const seconds = Math.round((value % 60_000) / 1000);
    return `${displayNumber(minutes)} min${seconds ? ` ${displayNumber(seconds)} s` : ''}`;
  }
  if (value >= 1000) return `${displayNumber(value / 1000)} s`;
  return `${displayNumber(value)} ms`;
}

export function formatBytes(bytes: number): string {
  const value = Math.max(0, bytes);
  if (value >= 1024 * 1024) return `${displayNumber(value / (1024 * 1024))} MiB`;
  if (value >= 1024) return `${displayNumber(value / 1024)} KiB`;
  return `${displayNumber(value)} B`;
}

export function formatConfigValue(entry: ConfigCatalogEntry, value: ConfigValue): string {
  if (entry.kind === 'boolean') return value === true ? 'Activado' : 'Desactivado';
  if (entry.kind === 'enum') {
    const option = entry.options?.find(candidate => candidate.value === String(value));
    return option?.label ?? String(value);
  }
  if (typeof value !== 'number') return String(value);
  switch (entry.kind) {
    case 'percent': return `${displayNumber(value * 100)} %`;
    case 'duration': return formatDurationMs(value);
    case 'seconds': return `${displayNumber(value)} s`;
    case 'bytes': return formatBytes(value);
    case 'ms_per_char': return `${displayNumber(value)} ms/carácter`;
    case 'integer': return `${displayNumber(value)}${entry.unit ? ` ${entry.unit}` : ''}`;
    default: return String(value);
  }
}
