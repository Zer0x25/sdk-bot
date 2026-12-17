import { requestJson as request, isRecord, type HttpFailure } from '../../lib/http';

export type ConfigSource = 'env' | 'runtime' | 'tuning' | 'default';
export type ConfigValue = number | boolean | string;

export interface ConfigItem {
  key: string;
  value: ConfigValue;
  source: ConfigSource;
  restartRequired: boolean;
  pendingRestart?: boolean;
  defaultValue?: ConfigValue;
  min?: number;
  max?: number;
  integer?: boolean;
  atMostKey?: string;
  label?: string;
  description?: string;
  group?: import('./configCatalog').ConfigGroupId;
  kind?: import('./configCatalog').ConfigKind;
  unit?: string;
  hint?: string;
  options?: Array<{ value: string; label: string }>;
  enum?: string[];
}

export interface ConfigResponse {
  items: ConfigItem[];
  configVersion: number;
  envOverrides?: Array<{ key: string; value: ConfigValue; source: ConfigSource }>;
}

export interface ConfigAuditEntry {
  actorId: string;
  action: string;
  key: string;
  oldValue: ConfigValue;
  newValue: ConfigValue;
  timestamp: string;
  requestId: string;
}

export interface ConfigAuditResponse {
  items: ConfigAuditEntry[];
}

export class ConfigApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string,
    readonly details: Array<{ field: string; reason: string }> = []) {
    super(message);
    this.name = 'ConfigApiError';
  }
}

function makeError(failure: HttpFailure): Error {
  if (failure.kind === 'timeout') return new ConfigApiError(0, 'NETWORK', 'La solicitud tardó demasiado.');
  if (failure.kind === 'invalid_json') {
    return new ConfigApiError(502, 'NETWORK', 'El servicio devolvió una respuesta inválida.');
  }
  if (failure.kind === 'network') {
    return new ConfigApiError(0, 'NETWORK', 'No se pudo conectar con el servicio de ajustes.');
  }
  if (failure.kind === 'invalid_body') {
    return new ConfigApiError(502, 'INVALID_RESPONSE', 'El servicio devolvió una respuesta inválida.');
  }
  const message = failure.status === 401 ? 'Tu sesión venció. Vuelve a iniciar sesión.'
    : failure.status === 403 ? 'Se requiere permiso de administración para cambiar ajustes.'
      : failure.status === 409 ? 'Otro cambio actualizó la configuración. Vuelve a cargar antes de guardar.'
        : failure.status === 422 ? 'Uno de los valores no es válido.'
          : 'No se pudo completar la operación de ajustes.';
  const rawDetails = isRecord(failure.payload) && isRecord(failure.payload.error)
    ? failure.payload.error.details : undefined;
  const details = failure.status === 422 && Array.isArray(rawDetails)
    ? rawDetails.flatMap(detail => isRecord(detail) && typeof detail.field === 'string'
      && typeof detail.reason === 'string' && detail.field.length <= 128
      && detail.reason.length > 0 && detail.reason.length <= 256
      ? [{ field: detail.field, reason: detail.reason }] : []).slice(0, 200)
    : [];
  return new ConfigApiError(failure.status, failure.code, message, details);
}

function requestJson<T>(pathname: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  return request<T>(pathname, init, { signal, makeError });
}

export function getConfig(signal?: AbortSignal): Promise<ConfigResponse> {
  return requestJson<ConfigResponse>('/v1/config', {}, signal);
}

export function patchConfig(
  expectedVersion: number,
  updates: Array<{ key: string; value: ConfigValue }>,
  resetKeys?: string[]
): Promise<ConfigResponse> {
  return requestJson<ConfigResponse>('/v1/config', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      expectedVersion,
      ...(updates.length > 0 ? { updates } : {}),
      ...(resetKeys && resetKeys.length > 0 ? { resetKeys } : {})
    })
  });
}

export function getConfigAudit(signal?: AbortSignal): Promise<ConfigAuditResponse> {
  return requestJson<ConfigAuditResponse>('/v1/config/audit', {}, signal);
}
