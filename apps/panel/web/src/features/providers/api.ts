import type { Contract } from '@sdk-bot/contracts';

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function requestJson<T>(pathname: string, init: RequestInit = {}, signal?: AbortSignal, timeoutMs = 15_000): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  let payload: unknown;
  let invalidJson = false;
  try {
    response = await fetch(`/api${pathname}`, {
      ...init,
      credentials: 'same-origin',
      headers: { accept: 'application/json', ...init.headers },
      signal: requestSignal
    });
    try { payload = await response.json(); }
    catch { invalidJson = true; throw new Error('Invalid JSON'); }
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AiApiError(0, invalidJson ? 'INVALID_RESPONSE' : 'NETWORK',
      timeout.aborted ? 'La solicitud tardó demasiado.' : 'No se pudo conectar con el servicio de IA.');
  }
  if (!response.ok) {
    const code = isRecord(payload) && isRecord(payload.error) && typeof payload.error.code === 'string'
      ? payload.error.code : 'REQUEST_FAILED';
    const message = response.status === 401 ? 'Tu sesión venció. Vuelve a iniciar sesión.'
      : response.status === 403 ? 'Se requiere permiso de administración para administrar IA.'
        : response.status === 404 ? 'Proveedor no encontrado.'
          : response.status === 409 ? 'La configuración cambió. Vuelve a cargar antes de guardar.'
            : response.status === 422 ? 'Revisa los datos del proveedor o la cascada.'
              : 'No se pudo completar la operación de IA.';
    throw new AiApiError(response.status, code, message);
  }
  if (!isRecord(payload)) throw new AiApiError(502, 'INVALID_RESPONSE', 'Respuesta inválida del servicio de IA.');
  return payload as T;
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
