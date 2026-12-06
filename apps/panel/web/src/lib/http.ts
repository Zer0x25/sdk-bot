// Cliente HTTP compartido del panel.
//
// Antes cada feature (settings, assistant, providers, system, channels) tenía su
// propia copia de `isRecord` y `requestJson`, con diferencias sutiles de timeout,
// formato de error y validación de cuerpo. Este módulo centraliza la mecánica y
// deja que cada feature conserve su clase de error y sus mensajes mediante
// `makeError`, de modo que el comportamiento observable no cambia.

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export type HttpFailureKind = 'timeout' | 'network' | 'invalid_json' | 'http' | 'invalid_body';

export interface HttpFailure {
  kind: HttpFailureKind;
  /** Código HTTP cuando `kind === 'http'`; 0/502 en el resto. */
  status: number;
  /** Código de error del servidor (best-effort) o genérico. */
  code: string;
  /** Cuerpo parseado, si lo hay. */
  payload: unknown;
}

export type HttpErrorFactory = (failure: HttpFailure) => Error;

export interface RequestJsonOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  makeError: HttpErrorFactory;
  /**
   * Cuando es `false`, no se exige que el cuerpo sea un objeto JSON y se
   * devuelve tal cual (lo usan features que validan el cuerpo en sus callers).
   */
  validateBody?: boolean;
}

function serverCode(payload: unknown): string {
  if (isRecord(payload) && isRecord(payload.error) && typeof payload.error.code === 'string') {
    return payload.error.code;
  }
  if (isRecord(payload) && typeof payload.code === 'string') return payload.code;
  return 'REQUEST_FAILED';
}

export async function requestJson<T>(
  pathname: string,
  init: RequestInit = {},
  options: RequestJsonOptions
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestSignal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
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
    try {
      payload = await response.json();
    } catch {
      invalidJson = true;
      throw new Error('Invalid JSON response');
    }
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (timeout.aborted) {
      throw options.makeError({ kind: 'timeout', status: 0, code: 'TIMEOUT', payload: undefined });
    }
    if (invalidJson) {
      throw options.makeError({ kind: 'invalid_json', status: 0, code: 'INVALID_RESPONSE', payload: undefined });
    }
    throw options.makeError({ kind: 'network', status: 0, code: 'NETWORK', payload: undefined });
  }
  if (!response.ok) {
    throw options.makeError({ kind: 'http', status: response.status, code: serverCode(payload), payload });
  }
  if (options.validateBody !== false && !isRecord(payload)) {
    throw options.makeError({ kind: 'invalid_body', status: 502, code: 'INVALID_RESPONSE', payload });
  }
  return payload as T;
}

/** `jsonInit` genérico para mutaciones JSON. */
export const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body)
});