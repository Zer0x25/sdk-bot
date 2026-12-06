import type { Contract } from '@sdk-bot/contracts';
import { requestJson as request, isRecord, type HttpFailure } from '../../lib/http';

export type AutomationProfilesResponse = Contract<'AutomationProfilesResponse'>;
export type ProfileInheritanceResponse = Contract<'ProfileInheritanceResponse'>;
export type PageCursor = Contract<'PageCursor'>;

export interface ProfileSummary {
  key: string;
  nombre: string;
  descripcion: string;
  usage?: 'global' | 'override' | 'unused';
}

export interface ProfileInheritanceItem {
  conversationId: string;
  profileKey: string | null;
  effectiveProfileKey: string;
  source: 'global' | 'override';
}

export interface ProfileFile {
  key: string;
  content: string;
  filename: string;
}

export interface CompiledProfile {
  key: string;
  nombre: string;
  descripcion: string;
  prompt: string;
}

export class AssistantApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'AssistantApiError';
  }
}

function makeError(failure: HttpFailure): Error {
  if (failure.kind === 'timeout') return new AssistantApiError(0, 'La solicitud tardó demasiado.');
  if (failure.kind === 'invalid_json') {
    return new AssistantApiError(502, 'El servicio devolvió una respuesta inválida.');
  }
  if (failure.kind === 'network') {
    return new AssistantApiError(0, 'No se pudo conectar con el servicio de perfiles.');
  }
  if (failure.kind === 'invalid_body') {
    return new AssistantApiError(502, 'El servicio devolvió una respuesta inválida.');
  }
  const message = failure.status === 401 ? 'Tu sesión venció. Vuelve a iniciar sesión.'
    : failure.status === 403 ? 'Se requiere permiso de administración para editar perfiles.'
      : failure.status === 404 ? 'No se encontró el perfil seleccionado.'
        : failure.status === 400 || failure.status === 422 ? 'El brain rechazó el perfil. Revisa su clave y las secciones requeridas.'
          : 'No se pudo completar la operación de perfiles.';
  return new AssistantApiError(failure.status, message);
}

// El cuerpo lo validan los callers (distintas formas por endpoint), por eso no se
// exige que sea un objeto JSON en la capa de transporte.
function requestJson(pathname: string, init: RequestInit = {}, signal?: AbortSignal): Promise<unknown> {
  return request<unknown>(pathname, init, { signal, makeError, validateBody: false });
}

export async function getEditableProfiles(signal?: AbortSignal): Promise<ProfileSummary[]> {
  const payload = await requestJson('/profiles', {}, signal);
  if (!isRecord(payload) || !Array.isArray(payload.profiles)) throw new AssistantApiError(502, 'La lista de perfiles tiene un formato inválido.');
  return payload.profiles.flatMap(item => {
    if (!isRecord(item) || typeof item.key !== 'string') return [];
    return [{
      key: item.key,
      nombre: typeof item.nombre === 'string' ? item.nombre : item.key,
      descripcion: typeof item.descripcion === 'string' ? item.descripcion : ''
    }];
  });
}

export async function getProfileInheritance(signal?: AbortSignal, cursor?: PageCursor): Promise<ProfileInheritanceResponse> {
  const query = new URLSearchParams({ limit: '100' });
  if (cursor) query.set('cursor', cursor);
  const payload = await requestJson(`/v1/profiles/inheritance?${query}`, {}, signal);
  if (!isRecord(payload) || !Array.isArray(payload.items)) throw new AssistantApiError(502, 'La herencia de perfiles tiene un formato inválido.');
  return payload as ProfileInheritanceResponse;
}

export async function getProfileFile(key: string, signal?: AbortSignal): Promise<ProfileFile> {
  const payload = await requestJson(`/profiles/${encodeURIComponent(key)}/file`, {}, signal);
  if (!isRecord(payload) || typeof payload.content !== 'string') throw new AssistantApiError(502, 'El archivo del perfil tiene un formato inválido.');
  return {
    key,
    content: payload.content,
    filename: typeof payload.filename === 'string' ? payload.filename : `${key}.md`
  };
}

export async function getCompiledProfile(key: string, signal?: AbortSignal): Promise<CompiledProfile> {
  const payload = await requestJson(`/profiles/${encodeURIComponent(key)}`, {}, signal);
  if (!isRecord(payload) || typeof payload.prompt !== 'string') throw new AssistantApiError(502, 'El prompt compilado tiene un formato inválido.');
  return {
    key,
    nombre: typeof payload.nombre === 'string' ? payload.nombre : key,
    descripcion: typeof payload.descripcion === 'string' ? payload.descripcion : '',
    prompt: payload.prompt
  };
}

export async function saveProfile(key: string, content: string) {
  const payload = await requestJson('/profiles/import', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, content })
  });
  if (!isRecord(payload) || payload.success !== true) throw new AssistantApiError(502, 'El perfil no quedó guardado.');
  return {
    key: typeof payload.key === 'string' ? payload.key : key,
    nombre: typeof payload.nombre === 'string' ? payload.nombre : key
  };
}

export async function reloadProfiles() {
  const payload = await requestJson('/profiles/reload', { method: 'POST' });
  if (!isRecord(payload) || payload.success === false) throw new AssistantApiError(502, 'No se pudieron recargar los perfiles del brain.');
  return true;
}

export async function deleteProfile(key: string) {
  const payload = await requestJson(`/profiles/${encodeURIComponent(key)}`, { method: 'DELETE' });
  if (!isRecord(payload) || payload.success !== true) throw new AssistantApiError(502, 'No se pudo eliminar el perfil.');
  return true;
}