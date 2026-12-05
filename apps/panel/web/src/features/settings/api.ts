export type ConfigSource = 'env' | 'runtime' | 'tuning' | 'default';
export type ConfigValue = number | boolean | string;

export interface ConfigItem {
  key: string;
  value: ConfigValue;
  source: ConfigSource;
  restartRequired: boolean;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function requestJson<T>(pathname: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  const timeoutSignal = AbortSignal.timeout(10_000);
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  let invalidJson = false;
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(`/api${pathname}`, {
      ...init,
      credentials: 'same-origin',
      headers: { accept: 'application/json', ...init.headers },
      signal: requestSignal
    });
    try { payload = await response.json(); }
    catch { invalidJson = true; throw new Error('Invalid JSON response'); }
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ConfigApiError(timeoutSignal.aborted ? 0 : invalidJson ? 502 : 0, 'NETWORK',
      timeoutSignal.aborted ? 'La solicitud tardó demasiado.'
        : invalidJson ? 'El servicio devolvió una respuesta inválida.'
          : 'No se pudo conectar con el servicio de ajustes.');
  }
  if (!response.ok) {
    const code = isRecord(payload) && isRecord(payload.error) && typeof payload.error.code === 'string'
      ? payload.error.code : 'REQUEST_FAILED';
    const message = response.status === 401 ? 'Tu sesión venció. Vuelve a iniciar sesión.'
      : response.status === 403 ? 'Se requiere permiso de administración para cambiar ajustes.'
        : response.status === 409 ? 'Otro cambio actualizó la configuración. Vuelve a cargar antes de guardar.'
          : response.status === 422 ? 'Uno de los valores no es válido.'
            : 'No se pudo completar la operación de ajustes.';
    const rawDetails = isRecord(payload) && isRecord(payload.error) ? payload.error.details : undefined;
    const details = response.status === 422 && Array.isArray(rawDetails)
      ? rawDetails.flatMap(detail => isRecord(detail) && typeof detail.field === 'string'
        && typeof detail.reason === 'string' && detail.field.length <= 128
        && detail.reason.length > 0 && detail.reason.length <= 256
        ? [{ field: detail.field, reason: detail.reason }] : []).slice(0, 200)
      : [];
    throw new ConfigApiError(response.status, code, message, details);
  }
  if (!isRecord(payload)) throw new ConfigApiError(502, 'INVALID_RESPONSE', 'El servicio devolvió una respuesta inválida.');
  return payload as T;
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
