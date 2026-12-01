import { afterEach, expect, it, vi } from 'vitest';
import { resetFactory, SystemApiError } from './api';
afterEach(() => vi.unstubAllGlobals());
it('informa un 503 RESET_FACTORY_DISABLED como rechazo seguro', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'RESET_FACTORY_DISABLED', message: 'deshabilitado' }), { status: 503, headers: { 'content-type': 'application/json' } })));
  try { await resetFactory(); throw new Error('expected rejection'); }
  catch (error) {
    expect(error).toBeInstanceOf(SystemApiError);
    expect((error as SystemApiError).code).toBe('RESET_FACTORY_DISABLED');
    expect((error as SystemApiError).message).toMatch(/No se ha borrado ningún dato/);
  }
});
