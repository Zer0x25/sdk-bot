import { afterEach, expect, it, vi } from 'vitest';
import { PanelApiError, sendConversationMessage, takeoverConversation } from './api';

const conversationId = '99999999-9999-4999-8999-999999999999';
const clientMessageId = '88888888-8888-4888-8888-888888888888';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('usa un solo plazo de 25 s para envío humano, incluido el cuerpo de respuesta', async () => {
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  let bodyRead = false;
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => ({
    ok: true,
    status: 202,
    json: () => {
      bodyRead = true;
      return new Promise<unknown>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')), { once: true });
      });
    }
  } as Response));
  vi.stubGlobal('fetch', fetchMock);

  const pending = sendConversationMessage(conversationId, {
    expectedVersion: '4', clientMessageId, text: 'Respuesta humana'
  });
  await Promise.resolve();
  await Promise.resolve();

  expect(timeout).toHaveBeenCalledExactlyOnceWith(25_000);
  expect(bodyRead).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [, init] = fetchMock.mock.calls[0];
  expect(init?.signal).toBe(deadline.signal);
  expect(JSON.parse(String(init?.body))).toMatchObject({ clientMessageId, text: 'Respuesta humana' });

  deadline.abort(new DOMException('deadline expired', 'TimeoutError'));
  await expect(pending).rejects.toMatchObject({
    name: 'PanelApiError', status: 0, code: 'OUTBOUND_DELIVERY_UNKNOWN'
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('convierte el timeout 503 del proxy en estado de entrega incierta, sin repetir POST', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal);
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: {
    code: 'TIMEOUT', message: 'Tiempo de respuesta agotado.'
  } }), { status: 503, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);

  await expect(sendConversationMessage(conversationId, {
    expectedVersion: '4', clientMessageId, text: 'Respuesta humana'
  })).rejects.toMatchObject({
    name: 'PanelApiError', status: 503, code: 'OUTBOUND_DELIVERY_UNKNOWN',
    message: expect.stringMatching(/Revisa el chat y concilia/)
  } satisfies Partial<PanelApiError>);

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(timeout).toHaveBeenCalledExactlyOnceWith(25_000);
});

it('no aplica el deadline de envío humano a otros POST del inbox', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.signal).toBeUndefined();
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);

  await takeoverConversation(conversationId, '4');

  expect(timeout).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
