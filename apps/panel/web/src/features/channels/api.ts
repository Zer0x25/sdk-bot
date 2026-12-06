import type { Contract } from '@sdk-bot/contracts';
import { requestJson as request, type HttpFailure } from '../../lib/http';

type AccountStatus = Contract<'AccountStatus'>;

export interface PairingStatus {
  active: boolean;
  method: 'qr' | 'code' | null;
  busy: boolean;
  code: string | null;
  phone: string | null;
  issuedAt: number | null;
  expiresAt: number | null;
  expired: boolean;
}

export interface QrState {
  qr: string | null;
  issuedAt: number | null;
  expiresAt: number | null;
  expired: boolean;
  session: boolean;
}

export interface TelegramSettingsMeta {
  configured: boolean;
  chatIdConfigured: boolean;
}

export interface PairingResult {
  success: boolean;
  code: string | null;
  issuedAt: number | null;
  expiresAt: number | null;
  needsRestart: boolean;
}

export class ChannelsApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'ChannelsApiError';
  }
}

function makeError(failure: HttpFailure): Error {
  if (failure.kind === 'timeout') return new ChannelsApiError(0, 'La solicitud tardó demasiado.');
  if (failure.kind === 'invalid_json') {
    return new ChannelsApiError(502, 'El servicio devolvió una respuesta inválida.');
  }
  if (failure.kind === 'network') {
    return new ChannelsApiError(0, 'No se pudo conectar con el servicio de canales.');
  }
  if (failure.kind === 'invalid_body') {
    return new ChannelsApiError(502, 'El servicio devolvió una respuesta inválida.');
  }
  const message = failure.status === 401 ? 'Tu sesión venció. Vuelve a iniciar sesión.'
    : failure.status === 403 ? 'Tu cuenta no tiene permiso para administrar canales.'
      : failure.status === 429 ? 'Se alcanzó el límite de solicitudes de QR. Espera antes de volver a intentarlo.'
        : 'No se pudo completar la acción de canal.';
  return new ChannelsApiError(failure.status, message);
}

function requestJson(pathname: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>(pathname, init, { signal, makeError });
}

function nullableNumber(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
}

function nullableString(value: unknown) {
  return typeof value === 'string' ? value : null;
}

export async function getPairingStatus(signal?: AbortSignal): Promise<PairingStatus> {
  const value = await requestJson('/pairing/status', {}, signal);
  const method = value.method === 'qr' || value.method === 'code' ? value.method : null;
  return {
    active: value.active === true,
    method,
    busy: value.busy === true,
    code: nullableString(value.code),
    phone: nullableString(value.phone),
    issuedAt: nullableNumber(value.issuedAt),
    expiresAt: nullableNumber(value.expiresAt),
    expired: value.expired === true
  };
}

async function postPairing(pathname: string, body: unknown = {}): Promise<PairingResult> {
  const value = await requestJson(pathname, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  return {
    success: value.success === true,
    code: nullableString(value.code),
    issuedAt: nullableNumber(value.issuedAt),
    expiresAt: nullableNumber(value.expiresAt),
    needsRestart: value.needsRestart === true
  };
}

export function refreshQr() {
  return postPairing('/qr/refresh');
}

export function requestPairingCode(phone: string) {
  return postPairing('/pairing', { phone });
}

export async function getTelegramSettingsMeta(signal?: AbortSignal): Promise<TelegramSettingsMeta> {
  const value = await requestJson('/telegram/settings/meta', {}, signal);
  return { configured: value.configured === true, chatIdConfigured: value.chatIdConfigured === true };
}

export async function saveTelegramSettings(token: string, chatId: string): Promise<boolean> {
  const value = await requestJson('/telegram/settings', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, chatId })
  });
  return value.success === true;
}

export function accountStatusLabel(status: AccountStatus | undefined) {
  if (status === 'connected') return 'Conectado';
  if (status === 'connecting') return 'Conectando';
  if (status === 'requires_auth') return 'Requiere vinculación';
  if (status === 'error') return 'Error';
  if (status === 'disconnected') return 'Desconectado';
  return 'Sin cuenta registrada';
}