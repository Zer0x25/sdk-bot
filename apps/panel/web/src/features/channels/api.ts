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
  constructor(readonly status: number, message: string, readonly payload?: unknown) {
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
  return new ChannelsApiError(failure.status, message, failure.payload);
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

export type TelegramConnection = 'open' | 'connecting' | 'closed' | 'unknown';

export interface TelegramLiveStatus {
  connection: TelegramConnection;
  lastDisconnectReason: string | null;
  lastConnectAt: string | null;
}

/**
 * Estado vivo del adaptador según /status del gateway. Es la fuente real del
 * badge: la cuenta v1 de Telegram puede estar duplicada/reordenada y mentir.
 */
export async function getTelegramLiveStatus(signal?: AbortSignal): Promise<TelegramLiveStatus> {
  const value = await requestJson('/status', {}, signal);
  const channels = value.channels && typeof value.channels === 'object' ? value.channels as Record<string, unknown> : {};
  const telegram = channels.telegram && typeof channels.telegram === 'object'
    ? channels.telegram as Record<string, unknown> : {};
  const raw = telegram.connection;
  const connection: TelegramConnection = raw === 'open' || raw === 'connecting' || raw === 'closed' ? raw : 'unknown';
  return {
    connection,
    lastDisconnectReason: typeof telegram.lastDisconnectReason === 'string' ? telegram.lastDisconnectReason : null,
    lastConnectAt: typeof telegram.lastConnectAt === 'string' ? telegram.lastConnectAt : null
  };
}

export function telegramLiveLabel(status: TelegramLiveStatus | undefined): string {
  if (!status) return 'Sin estado';
  if (status.connection === 'open') return 'Conectado';
  if (status.connection === 'connecting') return 'Conectando…';
  if (status.connection === 'closed') {
    switch (status.lastDisconnectReason) {
      case 'token_invalido': return 'Token inválido';
      case 'error_polling': return 'Error de conexión';
      case 'identidad_no_verificada': return 'Token no verificado';
      case 'sin_token': return 'Sin configurar';
      default: return 'Desconectado';
    }
  }
  return 'Sin estado';
}

export function telegramLiveTone(status: TelegramLiveStatus | undefined): 'is-connected' | 'is-connecting' | 'is-offline' {
  if (status?.connection === 'open') return 'is-connected';
  if (status?.connection === 'connecting') return 'is-connecting';
  return 'is-offline';
}

export async function saveTelegramSettings(token: string, chatId: string): Promise<boolean> {
  const value = await requestJson('/telegram/settings', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, chatId })
  });
  return value.success === true;
}

export interface TelegramTestResult {
  success: boolean;
  /** 'accepted' cuando Telegram confirmó; 'unknown' si pudo haberlo recibido; 'rejected' si lo rechazó. */
  delivery: 'accepted' | 'unknown' | 'rejected' | null;
  chatId: string | null;
  message: string | null;
}

function serverMessage(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const message = (payload as Record<string, unknown>).message;
  return typeof message === 'string' && message.trim() ? message : null;
}

/**
 * Prueba el token contra Telegram. Sin chatId, el gateway descubre el Chat ID
 * administrativo desde los updates del bot (requiere /start previo). El servidor
 * responde 200 con delivery 'unknown' cuando el envío no se pudo confirmar, y
 * 400 con delivery 'rejected' + mensaje cuando Telegram lo rechaza; ambos casos
 * se normalizan aquí sin lanzar, para que la página decida el aviso.
 */
export async function testTelegramSettings(token: string, chatId: string, idempotencyKey: string): Promise<TelegramTestResult> {
  try {
    const value = await requestJson('/telegram/test', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, chatId, idempotencyKey })
    });
    const delivery = value.delivery === 'accepted' || value.delivery === 'unknown' || value.delivery === 'rejected'
      ? value.delivery : null;
    return {
      success: value.success === true,
      delivery,
      chatId: typeof value.chatId === 'string' || typeof value.chatId === 'number' ? String(value.chatId) : null,
      message: serverMessage(value)
    };
  } catch (error) {
    if (error instanceof ChannelsApiError && error.status === 400) {
      return { success: false, delivery: 'rejected', chatId: null, message: serverMessage(error.payload) };
    }
    throw error;
  }
}

export function accountStatusLabel(status: AccountStatus | undefined) {
  if (status === 'connected') return 'Conectado';
  if (status === 'connecting') return 'Conectando';
  if (status === 'requires_auth') return 'Requiere vinculación';
  if (status === 'error') return 'Error';
  if (status === 'disconnected') return 'Desconectado';
  return 'Sin cuenta registrada';
}