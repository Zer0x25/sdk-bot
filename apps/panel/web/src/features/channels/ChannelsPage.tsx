import { usePanelSession } from '../../app/usePanelSession';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, RadioTower, RefreshCw, ShieldCheck, Smartphone, Wifi, WifiOff } from 'lucide-react';
import { getAccounts } from '../inbox/api';
import {
  accountStatusLabel,
  getPairingStatus,
  getTelegramLiveStatus,
  getTelegramSettingsMeta,
  refreshQr,
  requestPairingCode,
  saveTelegramSettings,
  telegramLiveLabel,
  telegramLiveTone,
  testTelegramSettings,
  type QrState
} from './api';

const TELEGRAM_TEST_PENDING_PREFIX = 'sdkbot_telegram_test_uncertain:';

interface PendingTelegramTests {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
}

/** Memoria en página si localStorage no está disponible (misma barrera que legacy). */
const pendingTelegramTests: PendingTelegramTests = new Map();

function telegramTestPendingKey(chatId: string) {
  return TELEGRAM_TEST_PENDING_PREFIX + (chatId ? `chat:${chatId}` : 'discover');
}

function readPendingTelegramTest(chatId: string): string {
  const keys = [telegramTestPendingKey(chatId), telegramTestPendingKey('')];
  try {
    for (const key of keys) {
      const stored = globalThis.localStorage?.getItem(key) || pendingTelegramTests.get(key);
      if (stored) return stored;
    }
    return '';
  } catch {
    return keys.map(key => pendingTelegramTests.get(key)).find(Boolean) ?? '';
  }
}

function writePendingTelegramTest(chatId: string, idempotencyKey: string) {
  const key = telegramTestPendingKey(chatId);
  pendingTelegramTests.set(key, idempotencyKey);
  try { globalThis.localStorage?.setItem(key, idempotencyKey); } catch { /* La barrera en página sigue activa. */ }
}

function clearPendingTelegramTest(chatId: string, expectedIdempotencyKey = '', relatedChatId = '') {
  const keys = new Set([telegramTestPendingKey(chatId), telegramTestPendingKey('')]);
  if (relatedChatId) keys.add(telegramTestPendingKey(relatedChatId));
  for (const key of keys) {
    let current = pendingTelegramTests.get(key) || '';
    try { current = globalThis.localStorage?.getItem(key) || current; } catch { /* Usa el valor en página. */ }
    if (expectedIdempotencyKey && current !== expectedIdempotencyKey) continue;
    pendingTelegramTests.delete(key);
    try { globalThis.localStorage?.removeItem(key); } catch { /* Storage no disponible: no bloquea. */ }
  }
}

function newTelegramTestKey() {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid || `tg-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function asError(value: unknown) {
  return value instanceof Error ? value : new Error('No se pudo completar la operación.');
}

function timeLabel(timestamp: number | null) {
  return timestamp === null ? null : new Date(timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function readQrState(raw: unknown): QrState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const qr = typeof value.qr === 'string' && value.qr.startsWith('data:image/') ? value.qr : null;
  return {
    qr,
    issuedAt: typeof value.issuedAt === 'number' ? value.issuedAt : null,
    expiresAt: typeof value.expiresAt === 'number' ? value.expiresAt : null,
    expired: value.expired === true,
    session: value.session === true
  };
}

function statusTone(status: string) {
  return status === 'connected' ? 'is-connected' : status === 'connecting' ? 'is-connecting' : 'is-offline';
}

type TelegramPhase = 'idle' | 'saving' | 'testing' | 'saving-chat-id';

const PHASE_LABEL: Record<TelegramPhase, string> = {
  idle: '',
  saving: 'Guardando token…',
  testing: 'Verificando con Telegram…',
  'saving-chat-id': 'Guardando destino…'
};

export function ChannelsPage() {
  const queryClient = useQueryClient();
  const [phone, setPhone] = useState('');
  const [token, setToken] = useState('');
  const [chatId, setChatId] = useState('');
  const [telegramPhase, setTelegramPhase] = useState<TelegramPhase>('idle');
  const [telegramVerified, setTelegramVerified] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  /** Token recién guardado en esta visita: permite reintentar sin reingresarlo. Nunca se persiste en storage. */
  const previousSavedTokenRef = useRef<string | null>(null);
  const [qrState, setQrState] = useState<QrState | null>(null);
  const [now, setNow] = useState(Date.now());
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sessionQuery = usePanelSession();
  const canManage = sessionQuery.data?.actor.capabilities.includes('admin:write') === true;
  const accountsQuery = useQuery({
    queryKey: ['channels', 'accounts'],
    queryFn: ({ signal }) => getAccounts(signal),
    enabled: sessionQuery.isSuccess,
    refetchInterval: 15_000,
    staleTime: 5_000
  });
  const pairingQuery = useQuery({
    queryKey: ['channels', 'pairing'],
    queryFn: ({ signal }) => getPairingStatus(signal),
    enabled: canManage,
    refetchInterval: query => query.state.data?.active ? 2_000 : false,
    staleTime: 0
  });
  const telegramMetaQuery = useQuery({
    queryKey: ['channels', 'telegram-meta'],
    queryFn: ({ signal }) => getTelegramSettingsMeta(signal),
    enabled: canManage,
    staleTime: 15_000
  });
  const telegramLiveQuery = useQuery({
    queryKey: ['channels', 'telegram-live'],
    queryFn: ({ signal }) => getTelegramLiveStatus(signal),
    enabled: sessionQuery.isSuccess,
    refetchInterval: 10_000,
    staleTime: 5_000
  });

  const pairingMutation = useMutation({
    mutationFn: async (request: { kind: 'qr' } | { kind: 'code'; phone: string }) =>
      request.kind === 'qr' ? refreshQr() : requestPairingCode(request.phone),
    onSuccess: async result => {
      setError(null);
      if (!result.success) {
        setNotice(null);
        setError(result.needsRestart
          ? 'El gateway no estaba activo; revisa el estado del servicio antes de vincular.'
          : 'No se pudo iniciar: puede haber otro método de vinculación activo o una solicitud pendiente.');
      } else {
        setNotice(result.code ? 'Código solicitado. Confirma el estado que aparece abajo.' : 'Solicitud enviada. El QR aparecerá aquí cuando Baileys lo emita.');
      }
      await queryClient.invalidateQueries({ queryKey: ['channels', 'pairing'] });
    },
    onError: value => { setNotice(null); setError(asError(value).message); }
  });

  const telegramMutation = useMutation({
    mutationFn: ({ disconnect }: { disconnect: boolean }) => saveTelegramSettings(disconnect ? '' : token.trim(), disconnect ? '' : chatId.trim()),
    onSuccess: async (success, variables) => {
      setError(null);
      if (!success) { setNotice(null); setError('No se pudo guardar la configuración de Telegram.'); return; }
      if (variables.disconnect) {
        setToken('');
        setChatId('');
        setTelegramVerified(false);
        setNotice('Telegram quedó desconectado.');
      } else {
        setNotice('Token guardado. Ahora envía /start al bot y pulsa «Guardar y verificar».');
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['channels', 'telegram-meta'] }),
        queryClient.invalidateQueries({ queryKey: ['channels', 'telegram-live'] }),
        queryClient.invalidateQueries({ queryKey: ['channels', 'accounts'] })
      ]);
    },
    onError: value => { setNotice(null); setError(asError(value).message); }
  });

  const pairing = pairingQuery.data;
  const whatsappAccount = accountsQuery.data?.items.find(account => account.channel === 'whatsapp');
  const whatsappConnected = whatsappAccount?.status === 'connected';
  const telegramLive = telegramLiveQuery.data;
  const telegramMeta = telegramMetaQuery.data;
  const telegramConfigured = telegramMeta?.configured === true;
  const telegramDestReady = telegramMeta?.chatIdConfigured === true;
  const telegramConnectedLive = telegramLive?.connection === 'open';
  /** Conectado y verificado: la tarjeta se compacta y oculta todo lo editable. */
  const telegramDone = (telegramConfigured && telegramDestReady && telegramConnectedLive) || telegramVerified;
  const showTelegramForm = !telegramDone || rotatingToken;
  const step1Done = telegramConfigured || token.trim() !== '';
  const step2Done = telegramPhase === 'testing' || telegramPhase === 'saving-chat-id' || telegramVerified || (telegramDestReady && telegramConnectedLive);
  const step3Done = telegramVerified || (telegramDestReady && telegramConnectedLive);
  const activeQr = pairing?.active === true && pairing.method === 'qr';
  const activeCode = pairing?.active === true && pairing.method === 'code';
  const qrSeconds = qrState?.expiresAt ? Math.max(0, Math.ceil((qrState.expiresAt - now) / 1000)) : null;
  const codeExpired = pairing?.expired === true || (pairing?.expiresAt !== null && pairing?.expiresAt !== undefined && now >= pairing.expiresAt);

  useEffect(() => {
    if (pairing?.method === 'code' && pairing.phone) setPhone(pairing.phone);
  }, [pairing?.method, pairing?.phone]);

  useEffect(() => {
    if (!canManage || !activeQr) return;
    setQrState(null);
    const source = new EventSource('/api/qr');
    source.onmessage = event => {
      try {
        const state = readQrState(JSON.parse(event.data));
        if (state) setQrState(state);
      } catch {
        setQrState(null);
      }
    };
    return () => source.close();
  }, [canManage, activeQr]);

  useEffect(() => {
    if (!pairing?.expiresAt && !qrState?.expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pairing?.expiresAt, qrState?.expiresAt]);

  function startQr() {
    setNotice(null);
    setError(null);
    setQrState(null);
    pairingMutation.mutate({ kind: 'qr' });
  }

  function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pairingMutation.isPending || !/\d{9,}/.test(phone.replace(/\D/g, ''))) return;
    setNotice(null);
    setError(null);
    setQrState(null);
    pairingMutation.mutate({ kind: 'code', phone });
  }

  const telegramBusy = telegramPhase !== 'idle' || telegramMutation.isPending;

  async function refreshTelegramMetaAndLive() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['channels', 'telegram-meta'] }),
      queryClient.invalidateQueries({ queryKey: ['channels', 'telegram-live'] })
    ]);
  }

  /**
   * Flujo a prueba de tontos en un solo botón: guarda el token una vez, verifica
   * contra Telegram (descubre el Chat ID si falta) y persiste el destino. El token
   * queda en memoria del formulario hasta terminar, así nunca hay que reingresarlo.
   */
  async function saveAndVerifyTelegram() {
    const typedToken = token.trim();
    const typedChatId = chatId.trim();
    const hasSavedToken = telegramMetaQuery.data?.configured === true;
    const effectiveToken = typedToken || (previousSavedTokenRef.current ?? '');
    if (!typedToken && !hasSavedToken) {
      setNotice(null);
      setError('Ingresa el token del bot para empezar.');
      return;
    }
    if (typedChatId && !/^-?[1-9]\d*$/.test(typedChatId)) return;
    if (telegramBusy) return;

    const verifyToken = typedToken || effectiveToken;
    if (!verifyToken && !hasSavedToken) {
      setNotice(null);
      setError('Ingresa el token del bot para empezar.');
      return;
    }

    const previousKey = readPendingTelegramTest(typedChatId);
    if (previousKey && !window.confirm('La verificación anterior pudo haberse enviado. Revisa el chat. ¿Confirmas enviar otra?')) {
      setNotice(null);
      setError('No se envió otra verificación. Revisa el chat antes de reintentar.');
      return;
    }
    if (previousKey) clearPendingTelegramTest(typedChatId, previousKey);
    const idempotencyKey = newTelegramTestKey();
    writePendingTelegramTest(typedChatId, idempotencyKey);

    setNotice(null);
    setError(null);
    setTelegramPhase('saving');
    try {
      if (typedToken) {
        const saved = await saveTelegramSettings(verifyToken, typedChatId);
        if (!saved) {
          clearPendingTelegramTest(typedChatId, idempotencyKey);
          setError('No se pudo guardar el token. Intenta de nuevo.');
          return;
        }
        previousSavedTokenRef.current = verifyToken;
        await refreshTelegramMetaAndLive();
      }

      setTelegramPhase('testing');
      const test = await testTelegramSettings(typedToken ? verifyToken : '', typedChatId, idempotencyKey);
      if (test.success && test.delivery === 'accepted') {
        const resolvedChatId = test.chatId || typedChatId;
        clearPendingTelegramTest(typedChatId, idempotencyKey, resolvedChatId);
        setTelegramPhase('saving-chat-id');
        const persistToken = typedToken || verifyToken;
        const persisted = resolvedChatId && persistToken
          ? await saveTelegramSettings(persistToken, resolvedChatId)
          : true;
        if (!persisted) {
          setError('La prueba llegó, pero no se pudo guardar el destino. Pulsa «Guardar y verificar» de nuevo.');
          return;
        }
        setChatId(resolvedChatId);
        setTelegramVerified(true);
        setRotatingToken(false);
        setToken('');
        previousSavedTokenRef.current = null;
        setNotice(resolvedChatId
          ? 'Telegram verificado y conectado. Recibirás el mensaje de prueba en tu chat.'
          : 'Telegram verificado. Falta registrar el Chat ID administrativo.');
        await refreshTelegramMetaAndLive();
        return;
      }
      if (test.delivery === 'unknown') {
        if (test.chatId) setChatId(test.chatId);
        setError('Telegram pudo haber recibido la verificación. Revisa el chat; para enviar otra, el panel te pedirá confirmación.');
        return;
      }
      clearPendingTelegramTest(typedChatId, idempotencyKey, test.chatId || typedChatId);
      setError('Error de verificación: ' + (test.message || 'No se pudo verificar la conexión.'));
    } catch {
      setError('No se confirmó el resultado. Revisa el chat antes de volver a verificar; el panel pedirá confirmación.');
    } finally {
      setTelegramPhase('idle');
      await refreshTelegramMetaAndLive();
    }
  }

  function submitTelegram(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveAndVerifyTelegram();
  }

  function disconnectTelegram() {
    if (!window.confirm('¿Desconectar Telegram y borrar su configuración guardada?')) return;
    setNotice(null);
    setError(null);
    setTelegramVerified(false);
    setRotatingToken(false);
    previousSavedTokenRef.current = null;
    telegramMutation.mutate({ disconnect: true });
  }

  function startRotatingToken() {
    setNotice(null);
    setError(null);
    setRotatingToken(true);
    setChatId('');
  }

  function cancelRotatingToken() {
    setNotice(null);
    setError(null);
    setRotatingToken(false);
    setToken('');
    setChatId('');
  }

  return (
    <section className="channels-page" aria-labelledby="channels-title">
      <header className="channels-header">
        <div>
          <p className="eyebrow"><RadioTower aria-hidden="true" size={14} /> Transporte y vinculación</p>
          <h1 id="channels-title">Canales</h1>
          <p className="channels-subtitle">Estado de las conexiones y acceso a las herramientas de configuración.</p>
        </div>
        {sessionQuery.isPending ? <span className="channels-permission">Comprobando permisos…</span>
          : sessionQuery.isError ? <span className="channels-permission" role="alert">No se pudo comprobar tu sesión.</span>
            : !canManage && <span className="channels-permission">Vista de solo lectura</span>}
      </header>

      {error && <p className="channels-feedback is-error" role="alert">{error}</p>}
      {notice && <p className="channels-feedback is-notice" role="status">{notice}</p>}

      <div className="channels-grid">
        <article className="channel-card" aria-labelledby="whatsapp-title">
          <header className="channel-card-header">
            <div className="channel-card-icon whatsapp-channel-icon"><Smartphone aria-hidden="true" size={19} /></div>
            <div><p className="eyebrow">Atención al cliente</p><h2 id="whatsapp-title">WhatsApp</h2></div>
            <span className={`channel-status ${statusTone(whatsappAccount?.status ?? 'disconnected')}`}>
              {whatsappAccount?.status === 'connected' ? <Wifi aria-hidden="true" size={13} /> : <WifiOff aria-hidden="true" size={13} />}
              {accountStatusLabel(whatsappAccount?.status)}
            </span>
          </header>
          <p className="channel-description">Vincula la sesión que ya administra el gateway. El panel no inicia otra instancia de WhatsApp.</p>

          {accountsQuery.isError && <p className="channels-inline-error" role="alert">No se pudo consultar el estado del canal.</p>}
          {canManage && (
            <div className="pairing-panel">
              {whatsappConnected ? (
                <p className="pairing-summary" role="status">La cuenta está conectada. No hace falta iniciar pairing.</p>
              ) : pairingQuery.isPending ? (
                <p className="pairing-summary" role="status">Consultando si hay una vinculación en curso…</p>
              ) : pairingQuery.isError ? (
                <div className="pairing-summary is-error" role="alert">
                  No se pudo consultar el estado de pairing.
                  <button type="button" onClick={() => void pairingQuery.refetch()}><RefreshCw aria-hidden="true" size={14} /> Reintentar</button>
                </div>
              ) : activeQr ? (
                <div className="pairing-active">
                  <h3>Vinculación por QR</h3>
                  {qrState?.qr && !qrState.expired ? (
                    <figure className="pairing-qr">
                      <img src={qrState.qr} alt="Código QR de WhatsApp para vincular el dispositivo" />
                      <figcaption>{qrSeconds === null ? 'Escanea el código desde WhatsApp.' : qrSeconds > 0 ? `Disponible ${qrSeconds} s más.` : 'El código venció.'}</figcaption>
                    </figure>
                  ) : qrState?.expired ? (
                    <p className="pairing-summary" role="status">El QR venció. Solicita uno nuevo cuando quieras continuar.</p>
                  ) : (
                    <p className="pairing-summary" role="status">Esperando el QR del gateway…</p>
                  )}
                  {pairing?.expiresAt && <p className="pairing-expiry">Ventana abierta hasta las {timeLabel(pairing.expiresAt)}.</p>}
                </div>
              ) : activeCode ? (
                <div className="pairing-active">
                  <h3>Vinculación por código</h3>
                  {pairing?.busy ? <p className="pairing-summary" role="status">Solicitando el código…</p>
                    : pairing?.code && <p className="pairing-code" aria-label="Código de vinculación">{pairing.code}</p>}
                  <p className="pairing-expiry">
                    {codeExpired ? 'La ventana recomendada venció; puedes pedir un código nuevo.'
                      : pairing?.expiresAt ? `Úsalo antes de las ${timeLabel(pairing.expiresAt)}.` : 'Usa el código desde WhatsApp en el teléfono.'}
                  </p>
                </div>
              ) : (
                <p className="pairing-summary">No hay una solicitud de vinculación activa.</p>
              )}

              {!whatsappConnected && !activeCode && !activeQr && (
                <button className="channel-primary-button" type="button" disabled={pairingMutation.isPending || pairing?.busy === true}
                  onClick={startQr}>
                  {pairingMutation.isPending && pairingMutation.variables?.kind === 'qr' ? 'Solicitando QR…' : 'Solicitar QR'}
                </button>
              )}

              {!whatsappConnected && (!activeQr && (!activeCode || codeExpired)) && (
                <form className="pairing-code-form" onSubmit={submitCode}>
                  <label htmlFor="whatsapp-phone">Número con código de país</label>
                  <div className="pairing-code-fields">
                    <input id="whatsapp-phone" type="tel" autoComplete="tel" inputMode="tel" value={phone}
                      onChange={event => setPhone(event.currentTarget.value)} placeholder="56912345678" />
                    <button type="submit" disabled={pairingMutation.isPending || phone.replace(/\D/g, '').length < 9 || pairing?.busy === true}>
                      {pairingMutation.isPending && pairingMutation.variables?.kind === 'code' ? 'Solicitando…' : codeExpired ? 'Nuevo código' : 'Pedir código'}
                    </button>
                  </div>
                  <p>El gateway impide alternar entre QR y código mientras una solicitud sigue vigente.</p>
                </form>
              )}
            </div>
          )}
        </article>

        <article className="channel-card" aria-labelledby="telegram-title">
          <header className="channel-card-header">
            <div className="channel-card-icon telegram-channel-icon"><RadioTower aria-hidden="true" size={19} /></div>
            <div><p className="eyebrow">Notificaciones administrativas</p><h2 id="telegram-title">Telegram</h2></div>
            <span className={`channel-status ${telegramLiveTone(telegramLive)}`} aria-label={telegramLiveLabel(telegramLive)}>
              {telegramLive?.connection === 'open' ? <Wifi aria-hidden="true" size={13} /> : <WifiOff aria-hidden="true" size={13} />}
              {telegramLiveQuery.isPending ? 'Consultando…' : telegramLiveLabel(telegramLive)}
            </span>
          </header>
          <p className="channel-description">
            {telegramDone && !showTelegramForm
              ? 'Bot conectado y verificado. Las notificaciones administrativas llegan a tu chat.'
              : 'Recibe avisos administrativos por Telegram. Sigue los 3 pasos: el panel guarda, verifica y completa el destino por ti.'}
          </p>

          {canManage && (
            <div className="telegram-admin-panel">
              {telegramMetaQuery.isPending ? <p className="pairing-summary" role="status">Consultando configuración…</p>
                : telegramMetaQuery.isError ? <p className="channels-inline-error" role="alert">No se pudo consultar la configuración.</p>
                  : <p className="telegram-config-state" role="status">
                    <ShieldCheck aria-hidden="true" size={15} />
                    {telegramDone ? 'Telegram conectado y verificado.'
                      : telegramConfigured
                        ? telegramDestReady ? 'Token y destino guardados en el servidor.' : 'Token guardado; falta el destino administrativo.'
                        : 'Sin credenciales guardadas todavía.'}
                    {telegramLive?.connection === 'open' && <span className="telegram-live-hint">Adaptador en vivo: escuchando.</span>}
                  </p>}

              {!showTelegramForm ? (
                <div className="telegram-connected">
                  <p className="telegram-connected-summary">
                    <Check aria-hidden="true" size={15} className="telegram-connected-check" />
                    Token y destino ya están guardados. No hace falta volver a ingresarlos.
                  </p>
                  <div className="telegram-actions">
                    <button className="channel-secondary-button" type="button" disabled={telegramBusy} onClick={startRotatingToken}>
                      Rotar token
                    </button>
                    <button className="channel-secondary-button" type="button"
                      disabled={telegramBusy} onClick={disconnectTelegram}>
                      {telegramMutation.isPending && telegramMutation.variables?.disconnect ? 'Desconectando…' : 'Desconectar'}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <ol className="telegram-steps" aria-label="Pasos para conectar Telegram">
                    <li className={step1Done ? 'is-done' : ''}>
                      <span className="telegram-step-badge" aria-hidden="true">{step1Done ? <Check size={13} /> : '1'}</span>
                      <span><strong>Token del bot</strong><small>Pégalo una sola vez. No vuelve a pedirse.</small></span>
                    </li>
                    <li className={step2Done ? 'is-done' : ''}>
                      <span className="telegram-step-badge" aria-hidden="true">{step2Done ? <Check size={13} /> : '2'}</span>
                      <span><strong>Envía /start al bot</strong><small>Desde tu Telegram, para que el bot te descubra.</small></span>
                    </li>
                    <li className={step3Done ? 'is-done' : ''}>
                      <span className="telegram-step-badge" aria-hidden="true">{step3Done ? <Check size={13} /> : '3'}</span>
                      <span><strong>Guardar y verificar</strong><small>Un botón: guarda, prueba y completa el Chat ID.</small></span>
                    </li>
                  </ol>

                  <form className="telegram-settings-form" onSubmit={submitTelegram}>
                    {(!telegramConfigured || rotatingToken) && (
                      <>
                        <label htmlFor="telegram-token">Token del bot</label>
                        <input id="telegram-token" type="password" autoComplete="new-password" value={token} disabled={telegramBusy}
                          onChange={event => setToken(event.currentTarget.value)}
                          placeholder="Pega el token de @BotFather" />
                      </>
                    )}
                    <label htmlFor="telegram-chat-id">Chat ID administrativo <span className="telegram-optional">(se completa solo)</span></label>
                    <input id="telegram-chat-id" type="text" inputMode="numeric" autoComplete="off" value={chatId} disabled={telegramBusy}
                      onChange={event => setChatId(event.currentTarget.value)} placeholder="Se detecta al verificar" />
                    <p aria-live="polite">
                      {telegramPhase !== 'idle' ? PHASE_LABEL[telegramPhase]
                        : telegramDestReady && telegramVerified ? 'Listo. Te llegó un mensaje de prueba a tu chat.'
                          : telegramConfigured
                            ? 'El token guardado nunca se vuelve a mostrar. Verifica o pega uno nuevo para rotarlo.'
                            : 'El token guardado nunca se vuelve a mostrar en el navegador.'}
                    </p>
                    <div className="telegram-actions">
                      <button className="channel-primary-button" type="submit"
                        disabled={telegramBusy || (!token.trim() && !telegramConfigured && !rotatingToken) || (rotatingToken && !token.trim()) || (chatId.trim() !== '' && !/^-?[1-9]\d*$/.test(chatId.trim()))}>
                        {telegramPhase !== 'idle' ? PHASE_LABEL[telegramPhase] : 'Guardar y verificar'}
                      </button>
                      {rotatingToken && (
                        <button className="channel-secondary-button" type="button" disabled={telegramBusy} onClick={cancelRotatingToken}>
                          Cancelar
                        </button>
                      )}
                      {!rotatingToken && telegramConfigured && <button className="channel-secondary-button" type="button"
                        disabled={telegramBusy} onClick={disconnectTelegram}>
                        {telegramMutation.isPending && telegramMutation.variables?.disconnect ? 'Desconectando…' : 'Desconectar'}
                      </button>}
                    </div>
                  </form>
                </>
              )}
            </div>
          )}
          {!canManage && telegramDestReady && (
            <p className="channels-readonly-note">Telegram está configurado. Solo una cuenta administradora puede cambiarlo.</p>
          )}
        </article>
      </div>

      {!canManage && !sessionQuery.isPending && !sessionQuery.isError && (
        <p className="channels-readonly-note">El estado proviene de la API de lectura. Para vincular WhatsApp o editar Telegram se requiere el permiso administrativo del panel.</p>
      )}
    </section>
  );
}
