import type { Contract } from '@sdk-bot/contracts';
import { requestJson as request, isRecord, type HttpFailure } from '../../lib/http';

export type PersonaPolicyResponse = Contract<'PersonaPolicyResponse'>;
export type PersonaPolicyItem = PersonaPolicyResponse['items'][number];
export type PersonaPolicyValue = PersonaPolicyItem['value'];
export type PersonaPolicyAuditEntry = Contract<'PersonaPolicyAuditEntry'>;
export type PersonaPolicyAuditResponse = Contract<'PersonaPolicyAuditResponse'>;
export type PersonaPresetsResponse = Contract<'PersonaPresetsResponse'>;
export type PersonaPreset = PersonaPresetsResponse['items'][number];

export class PersonaApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Array<{ field: string; reason: string }> = []
  ) {
    super(message);
    this.name = 'PersonaApiError';
  }
}

function makeError(failure: HttpFailure): Error {
  if (failure.kind === 'timeout') return new PersonaApiError(0, 'NETWORK', 'La solicitud tardó demasiado.');
  if (failure.kind === 'invalid_json') {
    return new PersonaApiError(502, 'NETWORK', 'El servicio devolvió una respuesta inválida.');
  }
  if (failure.kind === 'network') {
    return new PersonaApiError(0, 'NETWORK', 'No se pudo conectar con el servicio de persona.');
  }
  if (failure.kind === 'invalid_body') {
    return new PersonaApiError(502, 'INVALID_RESPONSE', 'El servicio devolvió una respuesta inválida.');
  }
  const message = failure.status === 401 ? 'Tu sesión venció. Vuelve a iniciar sesión.'
    : failure.status === 403 ? 'Se requiere permiso de administración para editar la persona.'
      : failure.status === 409 ? 'Otra persona actualizó la política. Vuelve a cargar antes de guardar.'
        : failure.status === 422 ? 'Uno de los valores no es válido.'
          : 'No se pudo completar la operación de persona.';
  const rawDetails = isRecord(failure.payload) && isRecord(failure.payload.error)
    ? failure.payload.error.details : undefined;
  const details = failure.status === 422 && Array.isArray(rawDetails)
    ? rawDetails.flatMap(detail => isRecord(detail) && typeof detail.field === 'string'
      && typeof detail.reason === 'string' && detail.field.length <= 128
      && detail.reason.length > 0 && detail.reason.length <= 256
      ? [{ field: detail.field, reason: detail.reason }] : []).slice(0, 100)
    : [];
  return new PersonaApiError(failure.status, failure.code, message, details);
}

function requestJson<T>(pathname: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  return request<T>(pathname, init, { signal, makeError });
}

export function getPersonaPolicy(signal?: AbortSignal): Promise<PersonaPolicyResponse> {
  return requestJson<PersonaPolicyResponse>('/v1/persona/policy', {}, signal);
}

export function patchPersonaPolicy(
  expectedVersion: number,
  updates: Array<{ key: string; value: PersonaPolicyValue }>,
  resetKeys?: string[]
): Promise<PersonaPolicyResponse> {
  return requestJson<PersonaPolicyResponse>('/v1/persona/policy', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      expectedVersion,
      ...(updates.length > 0 ? { updates } : {}),
      ...(resetKeys && resetKeys.length > 0 ? { resetKeys } : {})
    })
  });
}

export function getPersonaAudit(signal?: AbortSignal): Promise<PersonaPolicyAuditResponse> {
  return requestJson<PersonaPolicyAuditResponse>('/v1/persona/audit', {}, signal);
}

export function getPersonaPresets(signal?: AbortSignal): Promise<PersonaPresetsResponse> {
  return requestJson<PersonaPresetsResponse>('/v1/persona/presets', {}, signal);
}
