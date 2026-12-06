// Pure formatters, label maps and limits for the conversation thread.
// Extracted from ConversationThread.tsx; behaviour is unchanged.
import type { Message } from './api';

export const authorNames: Record<Message['authorKind'], string> = {
  customer: 'Cliente',
  ai: 'Asistente',
  operator: 'Equipo',
  external_self: 'Enviado desde el canal',
  system: 'Sistema',
  unknown: 'Autor sin confirmar'
};

export const mediaNames = {
  audio: 'Audio',
  image: 'Imagen',
  video: 'Video',
  document: 'Documento',
  unsupported: 'Archivo'
} as const;

export function messageBody(content: Message['content']) {
  if (content.type === 'text') return content.text;
  if (content.type === 'oversized') return 'Este mensaje supera el límite de texto visible.';
  if (content.caption) return content.caption;
  if (content.transcript) return content.transcript;
  if (content.type === 'audio' && content.transcriptionStatus === 'pending') return 'Audio recibido · transcripción pendiente';
  if (content.availability === 'failed') return `${mediaNames[content.type]} no disponible`;
  if (content.availability === 'expired') return `${mediaNames[content.type]} vencido`;
  return `${mediaNames[content.type]} recibido`;
}

const timeFormatter = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit' });
const searchTimeFormatter = new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short' });
export const MAX_OUTGOING_MESSAGE_CODE_POINTS = 4096;
export const MAX_OUTGOING_MESSAGE_UTF8_BYTES = 16 * 1024;

export function formatTime(timestamp: string) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return timeFormatter.format(date);
}

export function formatSearchTime(timestamp: string) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return searchTimeFormatter.format(date);
}

export function deliveryLabel(message: Message) {
  if (message.direction !== 'outbound') return '';
  if (message.deliveryStatus === 'queued') return 'En cola';
  if (message.deliveryStatus === 'sending') return 'Enviando';
  if (message.deliveryStatus === 'failed') return 'No enviado';
  if (message.deliveryStatus === 'delivery_unknown') return 'Entrega sin confirmar';
  if (message.deliveryStatus === 'cancelled') return 'Cancelado';
  return 'Enviado';
}