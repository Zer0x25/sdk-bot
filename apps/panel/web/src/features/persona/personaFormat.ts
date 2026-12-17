import type { PersonaPolicyItem, PersonaPolicyValue } from './api';

export type PersonaGroupId = 'activation' | 'identity' | 'context' | 'memory' | 'guard' | 'cost' | 'generation';

export const PERSONA_GROUPS: Array<{ id: PersonaGroupId; label: string; description: string }> = [
  { id: 'activation', label: 'Activación', description: 'Interruptores principales de la persona y la memoria.' },
  { id: 'identity', label: 'Identidad y divulgación', description: 'Modo de persona, política de divulgación y consentimiento.' },
  { id: 'context', label: 'Contexto', description: 'Ventana de conversación que recibe el modelo en cada turno.' },
  { id: 'memory', label: 'Memoria', description: 'Capas por contacto, wiki general, cuotas y curación.' },
  { id: 'guard', label: 'Guardia de persona', description: 'Detección de respuestas fuera de personaje (OOC).' },
  { id: 'cost', label: 'Costo y llamadas', description: 'Presupuesto de llamadas al modelo por turno.' },
  { id: 'generation', label: 'Generación', description: 'Muestreo del modelo y estilo global de voz.' }
];

const sourceLabels: Record<string, string> = {
  runtime: 'Guardado en Brain',
  env: 'Semilla de entorno',
  default: 'Predeterminado',
  derived: 'Según modo'
};

export function sourceLabel(source: string): string {
  return sourceLabels[source] ?? source;
}

const guardVerdictLabels: Record<string, string> = {
  allow: 'Permitir',
  rewritten: 'Reescribir',
  regenerated: 'Regenerar',
  fallback: 'Usar respaldo',
  handoff: 'Derivar a humano',
  blocked: 'Bloquear'
};

const guardCategoryLabels: Record<string, string> = {
  ai_self_disclosure: 'Autorrevelación de IA',
  system_meta: 'Meta del sistema',
  tool_error: 'Error de herramienta',
  identity_break: 'Ruptura de identidad',
  capability_break: 'Límite de capacidad',
  format_break: 'Formato Markdown',
  safety_refusal: 'Rechazo fuera de personaje',
  third_party_impersonation: 'Suplantación de tercero',
  high_stakes: 'Alto riesgo',
  disclosure_required: 'Divulgación permitida',
  benign: 'Posible falso positivo'
};

const guardClassifierLabels: Record<string, string> = {
  off: 'Desactivado',
  deterministic: 'Solo reglas',
  model: 'Clasificador del modelo',
  on_suspicion: 'Solo con sospecha',
  always: 'Siempre'
};

const personaModeLabels: Record<string, string> = {
  assistant: 'Asistente declarado',
  persona: 'Personaje ficticio',
  double: 'Doble digital del dueño',
  hybrid: 'Híbrido dueño + IA'
};

const guardModeLabels: Record<string, string> = {
  shadow: 'Sombra (solo registra)',
  enforce: 'Aplicar bloqueo'
};

const strictnessLabels: Record<string, string> = {
  low: 'Baja',
  medium: 'Media',
  high: 'Alta'
};

const disclosureLabels: Record<string, string> = {
  always: 'Siempre',
  on_direct_question: 'Si preguntan directamente',
  never_except_safety: 'Nunca, salvo seguridad'
};

const classifierPolicyLabels: Record<string, string> = {
  off: 'Desactivado',
  on_suspicion: 'Solo si hay sospecha',
  always: 'Siempre'
};

export function strictnessLabel(value: string): string {
  return strictnessLabels[value] ?? value;
}

export function disclosureLabel(value: string): string {
  return disclosureLabels[value] ?? value;
}

export function classifierPolicyLabel(value: string): string {
  return classifierPolicyLabels[value] ?? value;
}

export function guardVerdictLabel(verdict: string): string {
  return guardVerdictLabels[verdict] ?? verdict;
}

export function guardCategoryLabel(category: string): string {
  return guardCategoryLabels[category] ?? category;
}

export function guardClassifierLabel(classifier: string): string {
  return guardClassifierLabels[classifier] ?? classifier;
}

export function guardModeLabel(mode: string): string {
  return guardModeLabels[mode] ?? mode;
}

export function personaModeLabel(mode: string): string {
  return personaModeLabels[mode] ?? mode;
}

export function derivedDisclosureForMode(mode: unknown): string {
  if (mode === 'assistant') return 'always';
  if (mode === 'persona') return 'never_except_safety';
  return 'on_direct_question';
}

export function itemLabel(items: PersonaPolicyItem[], key: string): string {
  return items.find(item => item.key === key)?.label ?? key;
}

export function formatPersonaValue(item: PersonaPolicyItem, value: PersonaPolicyValue): string {
  if (typeof value === 'boolean') return value ? 'Activado' : 'Desactivado';
  if (typeof value === 'string') {
    const option = Array.isArray(item.options)
      ? item.options.find(candidate => candidate.value === value)
      : undefined;
    return option?.label ?? value;
  }
  if (typeof value === 'number') {
    if (item.unit === '%') return `${value} %`;
    const formatted = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 }).format(value);
    return item.unit ? `${formatted} ${item.unit}` : formatted;
  }
  return String(value);
}

export function projectedValues(
  items: PersonaPolicyItem[],
  draft: Record<string, PersonaPolicyValue>
): Map<string, PersonaPolicyValue> {
  const projected = new Map<string, PersonaPolicyValue>();
  for (const item of items) {
    if (Object.prototype.hasOwnProperty.call(draft, item.key)) projected.set(item.key, draft[item.key]);
    else if (item.key === 'persona.disclosure' && item.source === 'derived') {
      const mode = Object.prototype.hasOwnProperty.call(draft, 'persona.mode') ? draft['persona.mode'] : undefined;
      projected.set(item.key, derivedDisclosureForMode(mode ?? projected.get('persona.mode')));
    } else projected.set(item.key, item.value);
  }
  return projected;
}

export function itemDisplayValue(
  item: PersonaPolicyItem,
  draft: Record<string, PersonaPolicyValue>,
  projected: Map<string, PersonaPolicyValue>
): PersonaPolicyValue {
  if (Object.prototype.hasOwnProperty.call(draft, item.key)) return draft[item.key];
  if (item.key === 'persona.disclosure' && item.source === 'derived') {
    return projected.get(item.key) ?? item.value;
  }
  return item.value;
}

export function validatePersonaUpdates(
  items: PersonaPolicyItem[],
  updates: Array<{ key: string; value: PersonaPolicyValue }>,
  draft: Record<string, PersonaPolicyValue> = Object.fromEntries(updates.map(update => [update.key, update.value]))
): Record<string, string> {
  const byKey = new Map(items.map(item => [item.key, item]));
  const errors: Record<string, string> = {};
  for (const { key, value } of updates) {
    const item = byKey.get(key);
    if (!item) continue;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) errors[key] = 'Introduce un número válido.';
      else if (typeof item.min === 'number' && value < item.min) errors[key] = 'Valor por debajo del mínimo.';
      else if (typeof item.max === 'number' && value > item.max) errors[key] = 'Valor por encima del máximo.';
      else if (item.integer === true && !Number.isSafeInteger(value)) errors[key] = 'Debe ser un número entero.';
    }
    const allowed = Array.isArray(item.enum) ? item.enum : Array.isArray(item.options) ? item.options.map(option => option.value) : null;
    if (allowed && typeof value === 'string' && !allowed.includes(value)) {
      errors[key] = 'La opción no está permitida.';
    }
  }
  const projected = projectedValues(items, draft);
  const factsContact = projected.get('persona.memory.facts_per_contact');
  const factsCategory = projected.get('persona.memory.facts_per_category');
  if (typeof factsContact === 'number' && typeof factsCategory === 'number' && factsCategory > factsContact) {
    errors['persona.memory.facts_per_category'] = 'No puede superar el máximo de hechos por contacto.';
    errors['persona.memory.facts_per_contact'] = 'Debe ser mayor o igual al máximo por categoría.';
  }
  if (projected.get('persona.mode') === 'double' && projected.get('persona.double.consent') !== true) {
    errors['persona.double.consent'] = 'El modo doble requiere consentimiento del dueño.';
  }
  if (projected.get('persona.mode') === 'double'
    && projected.get('persona.disclosure') === 'never_except_safety'
    && projected.get('persona.double.legal_review') !== true) {
    errors['persona.double.legal_review'] = 'Esta divulgación en modo doble requiere revisión legal.';
  }
  return errors;
}

export function groupPersonaItems(items: PersonaPolicyItem[]): Array<{
  id: PersonaGroupId;
  label: string;
  description: string;
  items: PersonaPolicyItem[];
}> {
  const buckets = new Map<string, PersonaPolicyItem[]>();
  for (const item of items) {
    const bucket = buckets.get(item.group) ?? [];
    bucket.push(item);
    buckets.set(item.group, bucket);
  }
  return PERSONA_GROUPS.flatMap(group => {
    const matching = buckets.get(group.id) ?? [];
    return matching.length > 0 ? [{ ...group, items: matching }] : [];
  });
}
