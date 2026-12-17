import type { Contract } from '@sdk-bot/contracts';
import { requestJson as request, isRecord, type HttpFailure } from '../../lib/http';

export type PersonaPolicyResponse = Contract<'PersonaPolicyResponse'>;
export type PersonaPolicyItem = PersonaPolicyResponse['items'][number];
export type PersonaPolicyValue = PersonaPolicyItem['value'];
export type PersonaPolicyAuditEntry = Contract<'PersonaPolicyAuditEntry'>;
export type PersonaPolicyAuditResponse = Contract<'PersonaPolicyAuditResponse'>;
export type PersonaPresetsResponse = Contract<'PersonaPresetsResponse'>;
export type PersonaPreset = PersonaPresetsResponse['items'][number];
export type PersonaGuardTestRequest = Contract<'PersonaGuardTestRequest'>;
export type PersonaGuardTestResponse = Contract<'PersonaGuardTestResponse'>;
export type PersonaGuardEvent = Contract<'PersonaGuardEvent'>;
export type PersonaGuardEventsResponse = Contract<'PersonaGuardEventsResponse'>;
export type PersonaGuardStatsResponse = Contract<'PersonaGuardStatsResponse'>;
export type PersonaWikiFact = Contract<'PersonaWikiFact'>;
export type PersonaWikiFactsResponse = Contract<'PersonaWikiFactsResponse'>;
export type PersonaWikiProposal = Contract<'PersonaWikiProposal'>;
export type PersonaWikiProposalsResponse = Contract<'PersonaWikiProposalsResponse'>;
export type PersonaWikiProposalReviewResult = Contract<'PersonaWikiProposalReviewResult'>;
export type PersonaCurationRun = Contract<'PersonaCurationRun'>;
export type PersonaCurationRunsResponse = Contract<'PersonaCurationRunsResponse'>;
export type PersonaProfileSidecar = Contract<'PersonaProfileSidecar'>;
export type PersonaProfileEntry = Contract<'PersonaProfileEntry'>;
export type PersonaProfilesResponse = Contract<'PersonaProfilesResponse'>;
export type PersonaProfileSidecarWriteRequest = Contract<'PersonaProfileSidecarWriteRequest'>;
export type PersonaProfileSidecarRollbackRequest = Contract<'PersonaProfileSidecarRollbackRequest'>;
export type PersonaContactOverride = Contract<'PersonaContactOverride'>;
export type PersonaContactOverridesResponse = Contract<'PersonaContactOverridesResponse'>;
export type PersonaContactOverrideWriteRequest = Contract<'PersonaContactOverrideWriteRequest'>;
export type PersonaContactOverrideAuditResponse = Contract<'PersonaContactOverrideAuditResponse'>;
export type PersonaAnalyticsResponse = Contract<'PersonaAnalyticsResponse'>;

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
  const conflictMessages: Record<string, string> = {
    WIKI_FACT_ACTIVE_EXISTS: 'Ya existe un hecho activo para esa clave; retíralo o confirma el reemplazo.',
    WIKI_FACT_NOT_ACTIVE: 'El hecho ya no está activo.',
    WIKI_PROPOSAL_CONFLICT: 'La propuesta ya fue revisada.'
  };
  const message = failure.status === 401 ? 'Tu sesión venció. Vuelve a iniciar sesión.'
    : failure.status === 403 ? 'Se requiere permiso de administración para editar la persona.'
      : failure.status === 404 ? 'El recurso de persona no está disponible.'
        : failure.status === 409 ? (conflictMessages[failure.code] ?? 'La operación chocó con el estado actual.')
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

export function testPersonaGuard(
  input: PersonaGuardTestRequest,
  signal?: AbortSignal
): Promise<PersonaGuardTestResponse> {
  return requestJson<PersonaGuardTestResponse>('/v1/persona/guard/test', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input)
  }, signal);
}

export function getPersonaGuardEvents(
  params: { cursor?: string; limit?: number } = {},
  signal?: AbortSignal
): Promise<PersonaGuardEventsResponse> {
  const search = new URLSearchParams();
  if (params.cursor) search.set('cursor', params.cursor);
  if (params.limit !== undefined) search.set('limit', String(params.limit));
  const query = search.toString();
  return requestJson<PersonaGuardEventsResponse>(`/v1/persona/guard/events${query ? `?${query}` : ''}`, {}, signal);
}

export function setPersonaGuardFalsePositive(eventId: string, falsePositive: boolean): Promise<PersonaGuardEvent> {
  return requestJson<PersonaGuardEvent>(`/v1/persona/guard/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ falsePositive })
  });
}

export function getPersonaGuardStats(signal?: AbortSignal): Promise<PersonaGuardStatsResponse> {
  return requestJson<PersonaGuardStatsResponse>('/v1/persona/stats', {}, signal);
}

function wikiQuery(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}

export function getPersonaWikiFacts(
  params: { accountId: string; status?: string },
  signal?: AbortSignal
): Promise<PersonaWikiFactsResponse> {
  return requestJson<PersonaWikiFactsResponse>(`/v1/persona/wiki/general${wikiQuery(params)}`, {}, signal);
}

export function createPersonaWikiFact(input: {
  accountId: string;
  category: string;
  key: string;
  value: Record<string, string | number | boolean>;
  supersedeFactId?: string;
}): Promise<PersonaWikiFact> {
  return requestJson<PersonaWikiFact>('/v1/persona/wiki/general', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input)
  });
}

export function retractPersonaWikiFact(factId: string, accountId: string): Promise<PersonaWikiFact> {
  return requestJson<PersonaWikiFact>(`/v1/persona/wiki/general/${encodeURIComponent(factId)}/retract`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId })
  });
}

export function getPersonaWikiProposals(
  params: { accountId: string; status?: string },
  signal?: AbortSignal
): Promise<PersonaWikiProposalsResponse> {
  return requestJson<PersonaWikiProposalsResponse>(
    `/v1/persona/wiki/general/proposals${wikiQuery(params)}`, {}, signal);
}

export function createPersonaWikiProposal(input: {
  accountId: string;
  category: string;
  key: string;
  value: Record<string, string | number | boolean>;
  origin: 'owner_content' | 'conversation' | 'contact_promotion';
  sourceContactRef?: string;
  sourceExcerpt?: string;
}): Promise<PersonaWikiProposal> {
  return requestJson<PersonaWikiProposal>('/v1/persona/wiki/general/proposals', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input)
  });
}

export function approvePersonaWikiProposal(
  proposalId: string,
  input: { accountId: string; confirmSanitized: true; supersedeFactId?: string; note?: string }
): Promise<PersonaWikiProposalReviewResult> {
  return requestJson<PersonaWikiProposalReviewResult>(
    `/v1/persona/wiki/general/proposals/${encodeURIComponent(proposalId)}/approve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input)
    });
}

export function rejectPersonaWikiProposal(
  proposalId: string,
  input: { accountId: string; reason?: string }
): Promise<PersonaWikiProposal> {
  return requestJson<PersonaWikiProposal>(
    `/v1/persona/wiki/general/proposals/${encodeURIComponent(proposalId)}/reject`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input)
    });
}

export function runPersonaCuration(dryRun: boolean): Promise<PersonaCurationRun> {
  return requestJson<PersonaCurationRun>('/v1/persona/curation/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ dryRun })
  });
}

export function getPersonaCurationRuns(limit = 10, signal?: AbortSignal): Promise<PersonaCurationRunsResponse> {
  return requestJson<PersonaCurationRunsResponse>(`/v1/persona/curation/runs?limit=${limit}`, {}, signal);
}

export function getPersonaProfiles(signal?: AbortSignal): Promise<PersonaProfilesResponse> {
  return requestJson<PersonaProfilesResponse>('/v1/persona/profiles', {}, signal);
}

export function putPersonaProfileSidecar(
  profileKey: string,
  input: PersonaProfileSidecarWriteRequest
): Promise<PersonaProfileEntry> {
  return requestJson<PersonaProfileEntry>(
    `/v1/persona/profiles/${encodeURIComponent(profileKey)}/sidecar`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input)
    });
}

export function rollbackPersonaProfileSidecar(
  profileKey: string,
  input: PersonaProfileSidecarRollbackRequest
): Promise<PersonaProfileEntry> {
  return requestJson<PersonaProfileEntry>(
    `/v1/persona/profiles/${encodeURIComponent(profileKey)}/sidecar/rollback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input)
    });
}

export function getPersonaContactOverrides(signal?: AbortSignal): Promise<PersonaContactOverridesResponse> {
  return requestJson<PersonaContactOverridesResponse>('/v1/persona/contact-overrides', {}, signal);
}

export function putPersonaContactOverride(
  contactId: string,
  input: PersonaContactOverrideWriteRequest
): Promise<PersonaContactOverridesResponse> {
  return requestJson<PersonaContactOverridesResponse>(
    `/v1/persona/contact-overrides/${encodeURIComponent(contactId)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input)
    });
}

export function deletePersonaContactOverride(
  contactId: string,
  expectedVersion: number
): Promise<PersonaContactOverridesResponse> {
  return requestJson<PersonaContactOverridesResponse>(
    `/v1/persona/contact-overrides/${encodeURIComponent(contactId)}`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expectedVersion })
    });
}

export function getPersonaContactOverrideAudit(signal?: AbortSignal): Promise<PersonaContactOverrideAuditResponse> {
  return requestJson<PersonaContactOverrideAuditResponse>('/v1/persona/contact-overrides/audit', {}, signal);
}

export function getPersonaAnalytics(days: number, signal?: AbortSignal): Promise<PersonaAnalyticsResponse> {
  return requestJson<PersonaAnalyticsResponse>(`/v1/persona/analytics?days=${days}`, {}, signal);
}
