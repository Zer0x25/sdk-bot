// Pure types, presets and mapping helpers for the Providers page.
// Extracted from ProvidersPage.tsx; behaviour is unchanged.
import * as api from './api';
import type { AiConfig, AiProvider, AiProviderInput, AiProviderTestInput } from './api';

export interface Draft {
  id?: string;
  kind: AiProvider['kind'];
  name: string;
  baseUrl: string;
  auth: 'none' | 'bearer';
  enabled: boolean;
  allowPrivateNetwork: boolean;
  timeoutMs: number;
  modelIds: string;
  secret: string;
  clearSecret: boolean;
}

export interface ModelCatalogPage {
  items: string[];
  total: number;
  offset: number;
  nextOffset: number | null;
  cached: boolean;
  available: boolean;
  code?: string | null;
}

export interface CatalogRequest {
  source: 'draft' | 'saved';
  providerId?: string;
  providerName: string;
  refresh: boolean;
  query: string;
  offset: number;
}

export interface CatalogMutationRequest extends CatalogRequest {
  revision: number;
}

export interface PendingActivation {
  providerId: string;
  modelId: string;
  expectedVersion: number;
  removedUnavailable: number;
}

export interface RoutingUpdate {
  expectedVersion: number;
  cascade: AiConfig['cascade'];
  providerId: string;
  providerName: string;
  modelId: string;
  removedUnavailable: number;
  replacedFallback: boolean;
}

export const PROVIDER_PRESETS: Array<{ kind: AiProvider['kind']; label: string; name: string }> = [
  { kind: 'anthropic', label: 'Anthropic (Claude)', name: 'Anthropic' },
  { kind: 'openai', label: 'OpenAI', name: 'OpenAI' },
  { kind: 'gemini', label: 'Google Gemini', name: 'Gemini' },
  { kind: 'openrouter', label: 'OpenRouter', name: 'OpenRouter' },
  { kind: 'groq', label: 'Groq (legacy)', name: 'Groq' },
  { kind: 'openai_compatible', label: 'OpenAI compatible personalizado', name: 'Compatible personalizado' }
];

export function emptyDraft(): Draft {
  return {
    kind: 'openai', name: 'OpenAI', baseUrl: '', auth: 'bearer', enabled: true,
    allowPrivateNetwork: false, timeoutMs: 25_000, modelIds: '', secret: '', clearSecret: false
  };
}

export function toDraft(provider: AiProvider): Draft {
  return {
    id: provider.id, kind: provider.kind, name: provider.name, baseUrl: provider.baseUrl ?? '',
    auth: provider.auth, enabled: provider.enabled, allowPrivateNetwork: provider.allowPrivateNetwork,
    timeoutMs: provider.timeoutMs, modelIds: provider.modelIds.join(', '), secret: '', clearSecret: false
  };
}

export function parseModelIds(value: string) {
  return [...new Set(value.split(',').map(item => item.trim()).filter(Boolean))];
}

export function addModelId(value: string, modelId: string) {
  return [...new Set([...parseModelIds(value), modelId])].join(', ');
}

export function toInput(draft: Draft): AiProviderInput {
  const input: AiProviderInput = {
    kind: draft.kind, name: draft.name, modelIds: parseModelIds(draft.modelIds), timeoutMs: draft.timeoutMs,
    enabled: draft.enabled, allowPrivateNetwork: draft.allowPrivateNetwork, auth: draft.auth,
    baseUrl: draft.kind === 'openai_compatible' ? draft.baseUrl : null,
  };
  if (draft.id) input.id = draft.id;
  if (draft.secret) input.secret = { action: 'set', value: draft.secret };
  else if (draft.clearSecret) input.secret = { action: 'clear' };
  return input;
}

export function toTestInput(draft: Draft, includeModelIds = false): AiProviderTestInput {
  const input: AiProviderTestInput = {
    kind: draft.kind,
    name: draft.name,
    timeoutMs: draft.timeoutMs
  };
  if (draft.id) input.id = draft.id;
  if (draft.kind === 'openai_compatible') {
    input.baseUrl = draft.baseUrl;
    input.auth = draft.auth;
    input.allowPrivateNetwork = draft.allowPrivateNetwork;
  }
  if (includeModelIds) input.modelIds = parseModelIds(draft.modelIds);
  if (draft.secret) input.secret = { action: 'set', value: draft.secret };
  else if (draft.clearSecret) input.secret = { action: 'clear' };
  return input;
}

export function catalogFromTest(result: api.AiTestResult, request: CatalogRequest): ModelCatalogPage {
  const items = result.models ?? [];
  return {
    items,
    total: result.total ?? items.length,
    offset: result.offset ?? request.offset,
    nextOffset: result.nextOffset ?? null,
    cached: result.cached ?? false,
    available: result.available ?? result.ok,
    code: result.code
  };
}

export function describeKind(kind: AiProvider['kind']) {
  return PROVIDER_PRESETS.find(preset => preset.kind === kind)?.label ?? kind;
}

export function verificationBadgeLabel(state: AiProvider['models'][number]['state']) {
  return state === 'tested' ? 'Probado'
    : state === 'failed' ? 'Fallido'
      : state === 'discovered' ? 'Descubierto'
        : 'Guardado';
}

export function formatCheckedAt(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export type { AiConfig };