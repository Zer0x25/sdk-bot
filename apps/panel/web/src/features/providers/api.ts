import type { Contract } from '@sdk-bot/contracts';
import { requestJson as request, type HttpFailure } from '../../lib/http';

export type AiConfig = Contract<'AIConfigResponse'>;
export type AiProvider = Contract<'AIProvider'>;
export type AiProviderInput = Contract<'AIProviderInput'>;
export type AiProviderTestInput = Contract<'AIProviderTestProviderInput'>;
export type AiModels = Contract<'AIModelsResponse'>;
export type AiTestResult = Contract<'AIProviderTestResult'>;
export type AiAudit = Contract<'AIAuditResponse'>;
export type AiAudioCapabilities = Contract<'AIAudioCapabilitiesResponse'>;
export type AiAudioCapability = Contract<'AIAudioCapability'>;
export type AiAudioProbeResult = Contract<'AIAudioProbeResult'>;

export class AiApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'AiApiError';
  }
}

function makeError(failure: HttpFailure): Error {
  if (failure.kind === 'timeout') return new AiApiError(0, 'NETWORK', 'La solicitud tardó demasiado.');
  if (failure.kind === 'invalid_json') {
    return new AiApiError(0, 'INVALID_RESPONSE', 'No se pudo conectar con el servicio de IA.');
  }
  if (failure.kind === 'network') {
    return new AiApiError(0, 'NETWORK', 'No se pudo conectar con el servicio de IA.');
  }
  if (failure.kind === 'invalid_body') {
    return new AiApiError(502, 'INVALID_RESPONSE', 'Respuesta inválida del servicio de IA.');
  }
  const message = failure.status === 401 ? 'Tu sesión venció. Vuelve a iniciar sesión.'
    : failure.status === 403 ? 'Se requiere permiso de administración para administrar IA.'
      : failure.status === 404 ? 'Proveedor no encontrado.'
        : failure.status === 409 ? 'La configuración cambió. Vuelve a cargar antes de guardar.'
          : failure.status === 422 ? 'Revisa los datos del proveedor o la cascada.'
            : 'No se pudo completar la operación de IA.';
  return new AiApiError(failure.status, failure.code, message);
}

function requestJson<T>(pathname: string, init: RequestInit = {}, signal?: AbortSignal, timeoutMs = 15_000): Promise<T> {
  return request<T>(pathname, init, { signal, timeoutMs, makeError });
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
});

export function getAiConfig(signal?: AbortSignal): Promise<AiConfig> {
  return requestJson<AiConfig>('/v1/ai/config', {}, signal);
}

export function createAiProvider(input: AiProviderInput): Promise<AiConfig> {
  return requestJson<AiConfig>('/v1/ai/providers', jsonInit('POST', { provider: input }));
}

export function updateAiProvider(id: string, expectedVersion: number, input: AiProviderInput): Promise<AiConfig> {
  return requestJson<AiConfig>(`/v1/ai/providers/${encodeURIComponent(id)}`,
    jsonInit('PATCH', { expectedVersion, provider: input }));
}

export function deleteAiProvider(id: string, expectedVersion: number): Promise<AiConfig> {
  return requestJson<AiConfig>(`/v1/ai/providers/${encodeURIComponent(id)}?expectedVersion=${expectedVersion}`,
    { method: 'DELETE' });
}

export function setAiRouting(expectedVersion: number, cascade: AiConfig['cascade']): Promise<AiConfig> {
  return requestJson<AiConfig>('/v1/ai/routing', jsonInit('PUT', { expectedVersion, cascade }));
}

export function getAiModels(id: string, query: string, offset: number, limit = 50): Promise<AiModels> {
  const params = new URLSearchParams({ query, offset: String(offset), limit: String(limit) });
  return requestJson<AiModels>(`/v1/ai/providers/${encodeURIComponent(id)}/models?${params}`, {}, undefined, 20_000);
}

export function refreshAiModels(id: string, query: string, offset: number, limit = 50): Promise<AiModels> {
  const params = new URLSearchParams({ query, offset: String(offset), limit: String(limit) });
  return requestJson<AiModels>(`/v1/ai/providers/${encodeURIComponent(id)}/models/refresh?${params}`,
    { method: 'POST' }, undefined, 20_000);
}

export function testAiProvider(input: {
  mode: 'models' | 'generation'; providerId?: string; provider?: AiProviderTestInput;
  query?: string; offset?: number; limit?: number;
}): Promise<AiTestResult> {
  return requestJson<AiTestResult>('/v1/ai/provider-test', jsonInit('POST', input), undefined,
    input.mode === 'models' ? 20_000 : 90_000);
}

export function getAiAudit(signal?: AbortSignal): Promise<AiAudit> {
  return requestJson<AiAudit>('/v1/ai/audit', {}, signal);
}

export function getAiAudioCapabilities(signal?: AbortSignal): Promise<AiAudioCapabilities> {
  return requestJson<AiAudioCapabilities>('/v1/ai/audio-capabilities', {}, signal);
}

export function probeAiAudio(providerId: string, modelId: string): Promise<AiAudioProbeResult> {
  return requestJson<AiAudioProbeResult>(`/v1/ai/providers/${encodeURIComponent(providerId)}/audio-probe`,
    jsonInit('POST', { modelId }), undefined, 90_000);
}
