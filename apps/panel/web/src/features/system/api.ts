import { requestJson as request, isRecord, type HttpFailure } from '../../lib/http';

export type SystemComponent = 'gateway' | 'brain';

export interface SystemStatus {
  [key: string]: unknown;
}

export interface AdminCommandReply {
  type: string;
  text?: string;
  fileName?: string;
  caption?: string;
  base64?: string;
}

export interface AdminCommandResult {
  ok: boolean;
  replies: AdminCommandReply[];
}

export type CommandCategory = 'control' | 'access' | 'contacts' | 'profiles' | 'broadcast' | 'system';

export interface AdminCommandCatalogEntry {
  key: string;
  category: CommandCategory;
  categoryLabel: string;
  description: string;
  usage: string;
  aliases: string[];
  examples: string[];
  destructive: boolean;
  surfaces: string[];
}

export interface SystemActionResult {
  success: boolean;
  message: string;
}

export class SystemApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message);
    this.name = 'SystemApiError';
  }
}

function makeError(failure: HttpFailure): Error {
  if (failure.kind === 'timeout') return new SystemApiError(0, 'La solicitud tardó demasiado.');
  if (failure.kind === 'invalid_json') {
    return new SystemApiError(502, 'El servicio devolvió una respuesta inválida.');
  }
  if (failure.kind === 'network') return new SystemApiError(0, 'No se pudo conectar con el sistema.');
  if (failure.kind === 'invalid_body') {
    return new SystemApiError(502, 'El servicio devolvió una respuesta inválida.');
  }
  const code = isRecord(failure.payload) && typeof failure.payload.code === 'string'
    ? failure.payload.code : undefined;
  const message = code === 'RESET_FACTORY_DISABLED' ? 'Reset de fábrica deshabilitado por seguridad. No se ha borrado ningún dato.'
    : failure.status === 401 ? 'Tu sesión venció. Vuelve a iniciar sesión.'
      : failure.status === 403 ? 'Se requiere permiso de administración para acceder al sistema.'
        : failure.status === 404 ? 'La función solicitada no está disponible.'
          : 'No se pudo completar la operación del sistema.';
  return new SystemApiError(failure.status, message, code);
}

function requestJson(pathname: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>(pathname, init, { signal, makeError });
}

function parseActionResult(payload: Record<string, unknown>): SystemActionResult {
  return {
    success: payload.success === true,
    message: typeof payload.message === 'string' ? payload.message : ''
  };
}

export async function getSystemStatus(signal?: AbortSignal): Promise<SystemStatus> {
  return requestJson('/status', {}, signal);
}

function parseCatalog(payload: Record<string, unknown>): AdminCommandCatalogEntry[] {
  if (!Array.isArray(payload.commands)) return [];
  return payload.commands.flatMap((value): AdminCommandCatalogEntry[] => {
    if (!isRecord(value) || typeof value.key !== 'string' || typeof value.description !== 'string') return [];
    return [{
      key: value.key,
      category: (typeof value.category === 'string' ? value.category : 'system') as CommandCategory,
      categoryLabel: typeof value.categoryLabel === 'string' ? value.categoryLabel : '',
      description: value.description,
      usage: typeof value.usage === 'string' ? value.usage : '',
      aliases: Array.isArray(value.aliases) ? value.aliases.filter((alias): alias is string => typeof alias === 'string') : [],
      examples: Array.isArray(value.examples) ? value.examples.filter((example): example is string => typeof example === 'string') : [],
      destructive: value.destructive === true,
      surfaces: Array.isArray(value.surfaces) ? value.surfaces.filter((surface): surface is string => typeof surface === 'string') : []
    }];
  });
}

export async function getCommands(signal?: AbortSignal): Promise<AdminCommandCatalogEntry[]> {
  return parseCatalog(await requestJson('/commands', {}, signal));
}

export async function sendAdminCommand(command: string): Promise<AdminCommandResult> {
  const payload = await requestJson('/command', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ command })
  });
  if (!Array.isArray(payload.replies)) throw new SystemApiError(502, 'El comando devolvió una respuesta inválida.');
  const replies = payload.replies.flatMap((reply): AdminCommandReply[] => {
    if (!isRecord(reply) || typeof reply.type !== 'string') return [];
    return [{
      type: reply.type,
      ...(typeof reply.text === 'string' ? { text: reply.text } : {}),
      ...(typeof reply.fileName === 'string' ? { fileName: reply.fileName } : {}),
      ...(typeof reply.caption === 'string' ? { caption: reply.caption } : {}),
      ...(typeof reply.base64 === 'string' ? { base64: reply.base64 } : {})
    }];
  });
  return { ok: payload.ok === true, replies };
}

export async function startBrain(): Promise<SystemActionResult> {
  return parseActionResult(await requestJson('/brain/start', { method: 'POST' }));
}

export async function clearSystemLogs(component: SystemComponent): Promise<SystemActionResult> {
  return parseActionResult(await requestJson(`/logs?component=${encodeURIComponent(component)}`, { method: 'DELETE' }));
}

async function postConfirmed(pathname: string, body: Record<string, unknown> = { confirm: true }): Promise<SystemActionResult> {
  return parseActionResult(await requestJson(pathname, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  }));
}

export function resetWhatsAppSession() {
  return postConfirmed('/reset');
}

export function restartGateway() {
  return postConfirmed('/restart');
}

export function resetFactory() {
  return postConfirmed('/reset', { confirm: true, clean: true });
}
