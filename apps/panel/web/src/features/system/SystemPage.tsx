import { usePanelSession } from '../../app/usePanelSession';
import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, Download, HardDrive, Pause, Play, Power, RefreshCw,
  RotateCcw, ScrollText, Server, ShieldAlert, Terminal, Trash2
} from 'lucide-react';
import {
  clearSystemLogs,
  getCommands,
  getSystemStatus,
  resetFactory,
  resetWhatsAppSession,
  restartGateway,
  sendAdminCommand,
  startBrain,
  type AdminCommandCatalogEntry,
  type AdminCommandReply,
  type SystemComponent,
  SystemApiError
} from './api';
import {
  asRecord, textValue, numberValue, formatBytes, formatUptime, formatAge, formatLog, levelAccepted,
  MAX_COMMAND_LENGTH, MAX_LOG_LINES, MAX_DOCUMENT_BASE64_LENGTH, MAX_TERMINAL_ENTRIES,
  MAX_COMMAND_HISTORY, QUICK_COMMAND_KEYS,
  type SystemLogLine, type FactoryStep
} from './systemFormat';
import { getEditableProfiles } from '../assistant/api';
import { FactoryResetModal } from './FactoryResetModal';

interface TerminalEntry {
  id: number;
  command: string;
  replies: AdminCommandReply[];
  failed: boolean;
}

function SystemMetricCard({ title, rows, children }: {
  title: string;
  rows: Array<[string, string]>;
  children?: ReactNode;
}) {
  return (
    <article className="system-card">
      <h2>{title}</h2>
      <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {children && <div className="system-card-actions">{children}</div>}
    </article>
  );
}

export function SystemPage() {
  const queryClient = useQueryClient();
  const [logComponent, setLogComponent] = useState<SystemComponent>('gateway');
  const [logLevel, setLogLevel] = useState('all');
  const [logsPaused, setLogsPaused] = useState(false);
  const [logGeneration, setLogGeneration] = useState(0);
  const [logStatus, setLogStatus] = useState('');
  const [logNotice, setLogNotice] = useState<string | null>(null);
  const [logs, setLogs] = useState<SystemLogLine[]>([]);
  const logSequence = useRef(0);
  const logBox = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const [commandText, setCommandText] = useState('');
  const [commandError, setCommandError] = useState<string | null>(null);
  const [terminalEntries, setTerminalEntries] = useState<TerminalEntry[]>([]);
  const terminalSequence = useRef(0);
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const historyIndex = useRef(-1);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const [pendingDestructive, setPendingDestructive] = useState<string | null>(null);
  const commandInput = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState(false);
  const [factoryStep, setFactoryStep] = useState<FactoryStep>('closed');
  const [factorySeconds, setFactorySeconds] = useState(0);
  const [factoryWord, setFactoryWord] = useState('');
  const factoryWordInput = useRef<HTMLInputElement>(null);

  const sessionQuery = usePanelSession();
  const canManage = sessionQuery.data?.actor.capabilities.includes('admin:write') === true;
  const statusQuery = useQuery({
    queryKey: ['system', 'status'],
    queryFn: ({ signal }) => getSystemStatus(signal),
    enabled: canManage,
    refetchInterval: 10_000,
    staleTime: 5_000
  });

  const commandsQuery = useQuery({
    queryKey: ['system', 'commands'],
    queryFn: ({ signal }) => getCommands(signal),
    enabled: canManage,
    staleTime: Infinity,
    retry: false
  });
  const catalog = commandsQuery.data ?? [];

  const profilesQuery = useQuery({
    queryKey: ['assistant', 'editable-profiles'],
    queryFn: ({ signal }) => getEditableProfiles(signal),
    enabled: canManage,
    staleTime: 5_000
  });
  const availableProfiles = profilesQuery.data ?? [];

  const commandMutation = useMutation({
    mutationFn: sendAdminCommand,
    onSuccess: async (result, command) => {
      setTerminalEntries(current => [{ id: ++terminalSequence.current, command, replies: result.replies, failed: !result.ok }, ...current].slice(0, MAX_TERMINAL_ENTRIES));
      setCommandText('');
      setCommandError(null);
      await queryClient.invalidateQueries({ queryKey: ['system', 'status'] });
    },
    onError: value => {
      const message = value instanceof Error ? value.message : 'No se pudo enviar el comando.';
      setCommandError(value instanceof SystemApiError && (value.status === 0 || value.status >= 500)
        ? `${message} El comando pudo haberse ejecutado; verifica el estado antes de repetirlo.`
        : message);
    }
  });

  const brainMutation = useMutation({
    mutationFn: startBrain,
    onSuccess: async result => {
      setFeedback(result.message || (result.success ? 'El brain está iniciando.' : 'No se pudo iniciar el brain.'));
      setFeedbackError(!result.success);
      await queryClient.invalidateQueries({ queryKey: ['system', 'status'] });
    },
    onError: value => { setFeedback(value instanceof Error ? value.message : 'No se pudo iniciar el brain.'); setFeedbackError(true); }
  });

  const botToggleMutation = useMutation({
    mutationFn: sendAdminCommand,
    onSuccess: async result => {
      setFeedback(result.replies.find(reply => typeof reply.text === 'string')?.text || (result.ok ? 'Se actualizó el estado del bot.' : 'El comando no pudo cambiar el estado del bot.'));
      setFeedbackError(!result.ok);
      await queryClient.invalidateQueries({ queryKey: ['system', 'status'] });
    },
    onError: value => { setFeedback(value instanceof Error ? value.message : 'No se pudo aplicar el cambio del bot.'); setFeedbackError(true); }
  });

  const logClearMutation = useMutation({
    mutationFn: clearSystemLogs,
    onSuccess: result => {
      if (result.success) {
        setLogs([]);
        setLogNotice('Archivo activo limpiado; los logs rotados se conservan.');
        setLogGeneration(value => value + 1);
      } else setLogNotice(result.message || 'No se pudieron limpiar los logs.');
    },
    onError: value => setLogNotice(value instanceof Error ? value.message : 'No se pudieron limpiar los logs.')
  });

  const sessionResetMutation = useMutation({
    mutationFn: resetWhatsAppSession,
    onSuccess: result => {
      setFeedback(result.message || (result.success ? 'Se solicitó el reinicio y el borrado de la sesión.' : 'No se pudo resetear la sesión.'));
      setFeedbackError(!result.success);
    },
    onError: value => { setFeedback(value instanceof Error ? value.message : 'No se pudo resetear la sesión.'); setFeedbackError(true); }
  });

  const restartMutation = useMutation({
    mutationFn: restartGateway,
    onSuccess: result => {
      setFeedback(result.message || (result.success ? 'Se solicitó el reinicio del gateway.' : 'No se pudo reiniciar el gateway.'));
      setFeedbackError(!result.success);
    },
    onError: value => { setFeedback(value instanceof Error ? value.message : 'No se pudo reiniciar el gateway.'); setFeedbackError(true); }
  });

  const factoryMutation = useMutation({
    mutationFn: resetFactory,
    onSuccess: result => {
      setFactoryWord('');
      if (result.success) {
        setFactoryStep('closed');
        setFeedback(result.message || 'Reset limpio completado. El gateway se está reiniciando.');
        setFeedbackError(false);
      } else {
        setFactoryStep('uncertain');
        setFeedback(result.message || 'El reset informó un error. Verifica el estado antes de volver a intentarlo.');
        setFeedbackError(true);
      }
    },
    onError: value => {
      if (value instanceof SystemApiError && value.code === 'RESET_FACTORY_DISABLED') {
        setFactoryStep('closed'); setFactoryWord(''); setFeedback(value.message); setFeedbackError(true); return;
      }
      setFactoryStep('uncertain');
      setFactoryWord('');
      setFeedback(value instanceof Error
        ? `No se confirmó el resultado del reset: ${value.message} Verifica el sistema antes de repetir la operación.`
        : 'No se confirmó el resultado del reset. Verifica el sistema antes de repetir la operación.');
      setFeedbackError(true);
    }
  });

  useEffect(() => {
    if (!canManage) return;
    if (logsPaused) {
      setLogStatus('Pausado');
      return;
    }
    if (typeof EventSource === 'undefined') {
      setLogStatus('Este navegador no admite el stream de logs.');
      return;
    }
    setLogStatus('Conectando…');
    const source = new EventSource(`/api/logs?component=${logComponent}&history=100`);
    source.onopen = () => setLogStatus('En vivo');
    source.onmessage = event => {
      try {
        const payload = asRecord(JSON.parse(event.data));
        const parsed = formatLog(payload.line, logComponent, ++logSequence.current);
        if (!parsed) return;
        setLogStatus('En vivo');
        const viewport = logBox.current;
        stickToBottom.current = !viewport || viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 40;
        setLogs(current => [...current, parsed].slice(-MAX_LOG_LINES));
      } catch {
        // Ignore malformed SSE events; the stream remains open for the next line.
      }
    };
    source.onerror = () => setLogStatus('Conexión perdida; el navegador reintentará.');
    return () => source.close();
  }, [canManage, logComponent, logsPaused, logGeneration]);

  useEffect(() => {
    if (!stickToBottom.current || !logBox.current) return;
    logBox.current.scrollTop = logBox.current.scrollHeight;
  }, [logs]);

  useEffect(() => {
    if (factoryStep === 'reading' && factorySeconds === 0) {
      setFactoryStep('writing');
      setFactorySeconds(60);
      return;
    }
    if (factoryStep === 'writing' && factorySeconds === 0) {
      setFactoryStep('closed');
      setFactoryWord('');
      setFeedback('El tiempo para escribir venció. El reset limpio se canceló y no se borró nada.');
      setFeedbackError(false);
      return;
    }
    if (factoryStep !== 'reading' && factoryStep !== 'writing') return;
    const timer = window.setTimeout(() => setFactorySeconds(value => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [factorySeconds, factoryStep]);

  useEffect(() => {
    if (factoryStep === 'writing') factoryWordInput.current?.focus();
  }, [factoryStep]);

  const status = statusQuery.data;
  const bot = asRecord(status?.bot);
  const brain = asRecord(status?.brain);
  const brainHealth = asRecord(brain.health);
  const healthDetails = asRecord(brainHealth.health);
  const providers = asRecord(healthDetails.providers);
  const primaryProviderName = typeof providers.primary === 'string'
    ? providers.primary.replace(/\s*\([^)]*\)$/, '').trim()
    : textValue(asRecord(providers.primary).provider || asRecord(providers.primary).name, '—');
  const primaryModel = typeof providers.primary === 'string'
    ? /\(([^)]*)\)$/.exec(providers.primary)?.[1]?.trim() || '—'
    : textValue(asRecord(providers.primary).model);
  const memory = asRecord(status?.memory);
  const channelStates = asRecord(status?.channels);
  const whatsapp = asRecord(channelStates.whatsapp);
  const whatsappVersionRejected = whatsapp.lastDisconnectReason === 'wa_version_unavailable'
    || whatsapp.lastDisconnectReason === 'wa_version_rejected';
  const telegram = asRecord(channelStates.telegram);
  const database = asRecord(status?.database);
  const contactStates = asRecord(database.byState);
  const queue = asRecord(status?.queue);
  const broadcast = asRecord(status?.broadcast);
  const runtimeStats = asRecord(status?.runtimeStats);
  const counters = asRecord(status?.counters);
  const brainMemory = asRecord(healthDetails.memory);
  const brainMemoryAvailable = brainHealth.reachable === true && Object.keys(brainMemory).length > 0;
  const botPaused = bot.paused === true;
  const currentProfileKey = textValue(bot.profile);
  const currentGlobalMode = textValue(bot.globalMode || database.globalMode);
  const cleanConfirmationMatches = factoryWord.trim().toUpperCase() === 'BORRAR-TODO';
  const visibleLogs = logs.filter(line => levelAccepted(line.level, logLevel));
  let previousLogDate: string | null = null;
  const visibleLogsWithDate = visibleLogs.map(line => {
    const showDate = line.date !== null && line.date !== previousLogDate;
    if (line.date !== null) previousLogDate = line.date;
    return { line, showDate };
  });

  const suggestions = useMemo(() => {
    const text = commandText.trimStart().toLowerCase();
    if (!text.startsWith('/') || text.length < 2) return [] as Array<{ entry: AdminCommandCatalogEntry; value: string }>;
    const exact = catalog.some(entry => `/${entry.key}` === text || entry.aliases.includes(text));
    if (exact) return [] as Array<{ entry: AdminCommandCatalogEntry; value: string }>;
    /** @type {Array<{ entry: AdminCommandCatalogEntry; value: string }>} */
    const matches = [];
    for (const entry of catalog) {
      const alias = entry.aliases.find(candidate => candidate.startsWith(text));
      if (alias) matches.push({ entry, value: alias });
      else if (`/${entry.key}`.startsWith(text)) matches.push({ entry, value: `/${entry.key}` });
    }
    return matches.slice(0, 8);
  }, [commandText, catalog]);

  const quickCommands = useMemo(
    () => QUICK_COMMAND_KEYS
      .map(key => catalog.find(entry => entry.key === key))
      .filter((entry): entry is AdminCommandCatalogEntry => entry !== undefined),
    [catalog]
  );

  const matchedEntry = useMemo(() => {
    const text = commandText.trim().toLowerCase();
    if (!text.startsWith('/')) return null;
    return catalog.find(entry => `/${entry.key}` === text || entry.aliases.includes(text)) || null;
  }, [commandText, catalog]);

  function pushHistory(command: string) {
    setCommandHistory(current =>
      [command, ...current.filter((item, index) => index !== 0 || item !== command)].slice(0, MAX_COMMAND_HISTORY));
    historyIndex.current = -1;
  }

  function executeCommand(command: string) {
    pushHistory(command);
    setCommandError(null);
    setSuggestionsOpen(false);
    setPendingDestructive(null);
    commandMutation.mutate(command);
  }

  function navigateHistory(direction: 'older' | 'newer') {
    if (!commandHistory.length) return;
    const next = direction === 'older'
      ? (historyIndex.current < 0 ? 0 : Math.min(commandHistory.length - 1, historyIndex.current + 1))
      : (historyIndex.current <= 0 ? -1 : historyIndex.current - 1);
    historyIndex.current = next;
    setCommandText(next < 0 ? '' : commandHistory[next]);
    setSuggestionsOpen(false);
    setPendingDestructive(null);
  }

  function applySuggestion(value: string) {
    setCommandText(value);
    setSuggestionsOpen(false);
    setActiveSuggestion(0);
    setPendingDestructive(null);
    commandInput.current?.focus();
  }

  function onCommandKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      if (suggestionsOpen && suggestions.length) {
        event.preventDefault(); setActiveSuggestion(index => (index + 1) % suggestions.length);
      } else if (!suggestionsOpen) { event.preventDefault(); navigateHistory('newer'); }
    } else if (event.key === 'ArrowUp') {
      if (suggestionsOpen && suggestions.length) {
        event.preventDefault(); setActiveSuggestion(index => (index - 1 + suggestions.length) % suggestions.length);
      } else if (!suggestionsOpen) { event.preventDefault(); navigateHistory('older'); }
    } else if (event.key === 'Escape') {
      setSuggestionsOpen(false); setPendingDestructive(null);
    } else if (event.key === 'Tab' && suggestionsOpen && suggestions[activeSuggestion]) {
      event.preventDefault(); applySuggestion(suggestions[activeSuggestion].value);
    }
  }

  function runCommand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const command = commandText.trim();
    if (!command) return;
    if (command.length > MAX_COMMAND_LENGTH) {
      setCommandError(`El comando supera el límite de ${MAX_COMMAND_LENGTH} caracteres.`);
      return;
    }
    if (suggestionsOpen && suggestions[activeSuggestion]) {
      applySuggestion(suggestions[activeSuggestion].value);
      return;
    }
    const normalized = command.toLowerCase();
    const entry = catalog.find(candidate => `/${candidate.key}` === normalized || candidate.aliases.includes(normalized));
    if (entry?.destructive) {
      setPendingDestructive(command);
      setSuggestionsOpen(false);
      return;
    }
    executeCommand(command);
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback('Copiado al portapapeles.');
      setFeedbackError(false);
    } catch {
      setCommandError('No se pudo copiar al portapapeles.');
    }
  }

  function toggleBot() {
    const command = botPaused ? '/reanudar' : '/pausar';
    botToggleMutation.mutate(command);
  }

  function changeGlobalProfile(profileKey: string) {
    if (!profileKey || profileKey === currentProfileKey) return;
    botToggleMutation.mutate(`/perfil ${profileKey}`);
  }

  function changeGlobalMode(mode: string) {
    if (mode === currentGlobalMode) return;
    botToggleMutation.mutate(mode === 'allowed_all' ? '/permitir *' : '/ignorar *');
  }

  function changeAgendaPolicy(policy: string) {
    const actions: Record<string, { command: string; label: string; detail: string }> = {
      neutral: {
        command: '/quitar agenda', label: 'dejar neutro según el modo global',
        detail: 'quedarán neutros y el resultado dependerá del modo global'
      },
      allowed: {
        command: '/permitir agenda', label: 'permitir',
        detail: 'quedarán permitidos explícitamente'
      },
      ignored: {
        command: '/ignorar agenda', label: 'ignorar',
        detail: 'quedarán ignorados explícitamente'
      }
    };
    const action = actions[policy];
    if (!action || !window.confirm(`¿${action.label[0].toUpperCase()}${action.label.slice(1)} a todos los contactos de la agenda? Quedarán ${action.detail}; el modo global no cambia.`)) return;
    botToggleMutation.mutate(action.command);
  }

  function downloadReply(reply: AdminCommandReply) {
    const base64 = reply.base64 ?? '';
    if (!base64 || base64.length > MAX_DOCUMENT_BASE64_LENGTH
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
      setCommandError('El archivo del comando está vacío o supera el límite de descarga del panel.');
      return;
    }
    try {
      const binary = window.atob(base64);
      const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = (reply.fileName || 'archivo').split(/[\\/]/).pop()?.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 100) || 'archivo.bin';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      setCommandError('El panel no pudo preparar la descarga del archivo.');
    }
  }

  function requestSessionReset() {
    if (!window.confirm('¿Borrar la sesión guardada de WhatsApp y reiniciar el gateway? Tendrás que volver a vincular el dispositivo.')) return;
    setFeedback(null);
    sessionResetMutation.mutate();
  }

  function requestGatewayRestart() {
    if (!window.confirm('¿Reiniciar el gateway? La sesión de WhatsApp y los demás datos se conservarán.')) return;
    setFeedback(null);
    restartMutation.mutate();
  }

  function openFactoryReset() {
    if (!window.confirm('Reset limpio de fábrica: se borrará todo el estado operativo indicado en el siguiente aviso. Los perfiles Markdown se conservan. ¿Continuar?')) return;
    setFeedback(null);
    setFactoryWord('');
    setFactorySeconds(10);
    setFactoryStep('reading');
  }

  function closeFactoryReset() {
    if (factoryStep === 'submitting' || factoryStep === 'uncertain') return;
    setFactoryStep('closed');
    setFactoryWord('');
    setFeedback('Reset limpio cancelado. No se borró nada.');
    setFeedbackError(false);
  }

  function executeFactoryReset() {
    if (factoryStep !== 'writing' || !cleanConfirmationMatches || factoryMutation.isPending) return;
    setFactoryStep('submitting');
    setFeedback(null);
    factoryMutation.mutate();
  }

  function confirmClearLogs() {
    const name = logComponent === 'brain' ? 'Brain' : 'Gateway';
    if (!window.confirm(`¿Limpiar el archivo activo de logs de ${name}? Los archivos rotados se conservan.`)) return;
    setLogStatus('Limpiando…');
    logClearMutation.mutate(logComponent);
  }

  const sessionUnavailable = !sessionQuery.isPending && sessionQuery.isError;

  return (
    <section className="system-page" aria-labelledby="system-title">
      <header className="system-header">
        <div>
          <p className="eyebrow"><Activity aria-hidden="true" size={14} /> Operación y mantenimiento</p>
          <h1 id="system-title">Sistema</h1>
          <p className="system-subtitle">Diagnóstico, comandos administrativos y mantenimiento protegido.</p>
        </div>
        {sessionQuery.isPending ? <span className="system-permission">Comprobando permisos…</span>
          : sessionQuery.isError ? <span className="system-permission" role="alert">No se pudo comprobar tu sesión.</span>
            : !canManage && <span className="system-permission">Solo administración</span>}
      </header>

      {sessionUnavailable && <div className="system-state system-state-error" role="alert">
        <p>No se pudo comprobar la sesión. Vuelve a intentarlo.</p>
        <button className="system-secondary-button" type="button" onClick={() => void sessionQuery.refetch()}><RefreshCw aria-hidden="true" size={14} /> Reintentar</button>
      </div>}
      {sessionQuery.isSuccess && !canManage && (
        <div className="system-readonly" role="note">
          <ShieldAlert aria-hidden="true" size={22} />
          <div><h2>Se requiere permiso administrativo</h2><p>Estado detallado, logs, comandos y mantenimiento solo están disponibles para una sesión con <code>admin:write</code>.</p></div>
        </div>
      )}

      {sessionQuery.isSuccess && canManage && (
        <>
          {feedback && <p className={`system-feedback${feedbackError ? ' is-error' : ''}`} role={feedbackError ? 'alert' : 'status'}>{feedback}</p>}

          <section className="system-section" aria-labelledby="system-diagnostics-title">
            <div className="system-section-heading">
              <div><p className="eyebrow"><Server aria-hidden="true" size={13} /> Diagnóstico</p><h2 id="system-diagnostics-title">Estado de procesos y canales</h2></div>
              <button className="system-secondary-button" type="button" onClick={() => void statusQuery.refetch()} disabled={statusQuery.isFetching}>
                <RefreshCw aria-hidden="true" size={14} /> {statusQuery.isFetching ? 'Actualizando…' : 'Actualizar'}
              </button>
            </div>

            {statusQuery.isPending && <div className="system-state" role="status">Cargando diagnóstico…</div>}
            {statusQuery.isError && <div className="system-state system-state-error" role="alert">
              <p>{statusQuery.error instanceof Error ? statusQuery.error.message : 'No se pudo cargar el estado del gateway.'}</p>
              <button className="system-secondary-button" type="button" onClick={() => void statusQuery.refetch()}><RefreshCw aria-hidden="true" size={14} /> Reintentar</button>
            </div>}
            {status && <div className="system-status-grid">
              <SystemMetricCard title="Gateway" rows={[
                ['Estado', textValue(status.status)],
                ['Tiempo activo', formatUptime(status.uptime_seconds)],
                ['Node', textValue(status.node)],
                ['Proceso', String(numberValue(status.pid, 0))],
                ['Memoria RSS', formatBytes(memory.rss)],
                ['Heap', `${formatBytes(memory.heapUsed)} / ${formatBytes(memory.heapTotal)}`]
              ]} />
              <SystemMetricCard title="Canales" rows={[
                ['WhatsApp', whatsappVersionRejected ? 'Conexión rechazada por WhatsApp (405)' : textValue(whatsapp.connection)],
                ['Reintentos WA', String(numberValue(whatsapp.reconnectAttempt))],
                ['Telegram', textValue(telegram.connection)],
                ['Reintentos TG', String(numberValue(telegram.reconnectAttempt))],
                ['Admin WA', bot.adminLinked === true ? 'Vinculado' : '—']
              ]} />
              <SystemMetricCard title="Brain" rows={[
                ['Estado', textValue(brainHealth.state)],
                ['Tiempo activo', typeof healthDetails.uptime_seconds === 'number' ? formatUptime(healthDetails.uptime_seconds) : '—'],
                ['Proveedor principal', primaryProviderName],
                ['Modelo', primaryModel],
                ['Llamadas IA', String(numberValue(brain.aiCalls))],
                ['Último error', textValue(brain.lastErrorMsg || brainHealth.lastError, 'Sin errores reportados').slice(0, 180)]
              ]}>
                {(brainHealth.state === 'Stopped' || brainHealth.reachable === false) && (
                  <button className="system-primary-button" type="button" onClick={() => brainMutation.mutate()} disabled={brainMutation.isPending}>
                    <Power aria-hidden="true" size={14} /> {brainMutation.isPending ? 'Iniciando…' : 'Iniciar brain'}
                  </button>
                )}
              </SystemMetricCard>
              <SystemMetricCard title="Memoria del Brain" rows={[
                ['Mensajes', brainMemoryAvailable ? String(numberValue(brainMemory.messages)) : '—'],
                ['Chats', brainMemoryAvailable ? String(numberValue(brainMemory.chats)) : '—'],
                ['Base de datos', brainMemoryAvailable ? formatBytes(brainMemory.size_bytes) : '—']
              ]} />
              <SystemMetricCard title="Bot y automatización" rows={[
                ['Bot', botPaused ? 'Pausado' : 'Activo'],
                ['Perfil global', textValue(bot.profile)],
                ['Modo global', textValue(bot.globalMode || database.globalMode)],
                ['Mensajes recibidos', String(numberValue(runtimeStats.receivedMessages))],
                ['Mensajes enviados', String(numberValue(counters.sentMessages))]
              ]}>
                <button className="system-secondary-button" type="button" onClick={toggleBot} disabled={botToggleMutation.isPending || commandMutation.isPending}>
                  {botPaused ? <Play aria-hidden="true" size={14} /> : <Pause aria-hidden="true" size={14} />}
                  {botToggleMutation.isPending ? 'Aplicando…' : botPaused ? 'Reanudar bot' : 'Pausar bot'}
                </button>
                <label className="system-global-select">
                  <span>Perfil global</span>
                  <select aria-label="Perfil global" value={currentProfileKey} disabled={botToggleMutation.isPending || profilesQuery.isPending} onChange={event => changeGlobalProfile(event.currentTarget.value)}>
                    {!availableProfiles.some(profile => profile.key === currentProfileKey) && <option value={currentProfileKey}>{currentProfileKey}</option>}
                    {availableProfiles.map(profile => (
                      <option key={profile.key} value={profile.key}>{profile.nombre} ({profile.key})</option>
                    ))}
                  </select>
                </label>
                <label className="system-global-select">
                  <span>Modo global</span>
                  <select aria-label="Modo global" value={currentGlobalMode} disabled={botToggleMutation.isPending} onChange={event => changeGlobalMode(event.currentTarget.value)}>
                    <option value="ignored_all">Ignorar a todos</option>
                    <option value="allowed_all">Permitir a todos</option>
                    {!['ignored_all', 'allowed_all'].includes(currentGlobalMode) && <option value={currentGlobalMode}>{currentGlobalMode}</option>}
                  </select>
                </label>
                <label className="system-global-select">
                  <span>Agenda</span>
                  <select aria-label="Agenda" value="" disabled={botToggleMutation.isPending || commandMutation.isPending} onChange={event => changeAgendaPolicy(event.currentTarget.value)}>
                    <option value="">Aplicar a la agenda…</option>
                    <option value="neutral">Neutro (según global)</option>
                    <option value="allowed">Permitido</option>
                    <option value="ignored">Ignorado</option>
                  </select>
                </label>
              </SystemMetricCard>
              <SystemMetricCard title="Contactos" rows={[
                ['Agenda', String(numberValue(database.contacts))],
                ['Permitidos', String(numberValue(contactStates.permitido))],
                ['Ignorados', String(numberValue(contactStates.ignorado))],
                ['Handoff', String(numberValue(contactStates.handoff))],
                ['Neutros', String(numberValue(contactStates.neutro))]
              ]} />
              <SystemMetricCard title="Broadcast" rows={[
                ['Estado', broadcast.enabled === true ? 'Activado' : 'Desactivado'],
                ['Pendientes', String(numberValue(broadcast.pending))],
                ['Enviando', String(numberValue(broadcast.sending))],
                ['Entrega incierta', String(numberValue(broadcast.deliveryUnknown))],
                ['Total', String(numberValue(broadcast.total))],
                ['Límite diario', String(numberValue(broadcast.dailyLimit))]
              ]} />
              <SystemMetricCard title="Cola" rows={[
                ['Mensajes', `${numberValue(queue.pending)} / ${numberValue(queue.max)}`],
                ['Más antiguo', formatAge(queue.oldestAt)]
              ]} />
            </div>}
          </section>

          <section className="system-section" aria-labelledby="system-terminal-title">
            <div className="system-section-heading">
              <div><p className="eyebrow"><Terminal aria-hidden="true" size={13} /> Comandos</p><h2 id="system-terminal-title">Consola administrativa</h2></div>
            </div>
            <p className="system-help">Ejecuta los comandos del chat administrativo mediante el mismo manejador. No es una shell del sistema operativo. Usa <code>↑</code>/<code>↓</code> para el historial y <code>Tab</code> para completar.</p>
            {quickCommands.length > 0 && (
              <div className="system-command-chips" aria-label="Comandos rápidos">
                {quickCommands.map(entry => (
                  <button className="system-chip" type="button" key={entry.key} onClick={() => applySuggestion(`/${entry.key}`)}>
                    {`/${entry.key}`}
                  </button>
                ))}
              </div>
            )}
            <div className="system-terminal-composer">
              <form className="system-terminal-form" onSubmit={runCommand}>
                <label className="visually-hidden" htmlFor="system-command-input">Comando administrativo</label>
                <input ref={commandInput} id="system-command-input" value={commandText}
                  onChange={event => {
                    setCommandText(event.currentTarget.value);
                    setSuggestionsOpen(true);
                    setActiveSuggestion(0);
                    setPendingDestructive(null);
                  }}
                  onKeyDown={onCommandKeyDown} onFocus={() => setSuggestionsOpen(true)}
                  maxLength={MAX_COMMAND_LENGTH} autoComplete="off" placeholder="Ej.: /estado o /pausar"
                  role="combobox" aria-expanded={suggestionsOpen && suggestions.length > 0}
                  aria-controls="system-command-suggestions" aria-autocomplete="list"
                  disabled={commandMutation.isPending || botToggleMutation.isPending} />
                <button className="system-primary-button" type="submit" disabled={commandMutation.isPending || botToggleMutation.isPending || !commandText.trim()}>
                  <Terminal aria-hidden="true" size={14} /> {commandMutation.isPending ? 'Ejecutando…' : 'Ejecutar'}
                </button>
              </form>
              {suggestionsOpen && suggestions.length > 0 && (
                <ul className="system-suggestions" id="system-command-suggestions" role="listbox" aria-label="Sugerencias de comandos">
                  {suggestions.map((suggestion, index) => (
                    <li key={suggestion.entry.key} role="option" aria-selected={index === activeSuggestion}
                      className={index === activeSuggestion ? 'is-active' : ''}>
                      <button className="system-suggestion" type="button" tabIndex={-1}
                        onMouseDown={event => event.preventDefault()}
                        onMouseEnter={() => setActiveSuggestion(index)}
                        onClick={() => applySuggestion(suggestion.value)}>
                        <code>{suggestion.value}</code>
                        <span>{suggestion.entry.description}{suggestion.entry.destructive ? ' ⚠️' : ''}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {pendingDestructive && (
              <div className="system-destructive-confirm" role="alert">
                <p>⚠️ <code>{pendingDestructive}</code> es un comando destructivo. Confirma solo si sabes lo que hace.</p>
                <div className="system-destructive-actions">
                  <button className="system-danger-button" type="button" disabled={commandMutation.isPending}
                    onClick={() => executeCommand(pendingDestructive)}>
                    <Trash2 aria-hidden="true" size={14} /> Confirmar
                  </button>
                  <button className="system-secondary-button" type="button" onClick={() => setPendingDestructive(null)}>Cancelar</button>
                </div>
              </div>
            )}
            <div className="system-terminal-meta">
              <span className="system-character-count">{commandText.length} / {MAX_COMMAND_LENGTH} caracteres</span>
              {matchedEntry && <span className={`system-command-badge${matchedEntry.destructive ? ' is-destructive' : ''}`}>
                /{matchedEntry.key} · {matchedEntry.categoryLabel}{matchedEntry.destructive ? ' · destructivo' : ''}
              </span>}
              {terminalEntries.length > 0 && (
                <button className="system-secondary-button system-terminal-clear" type="button"
                  onClick={() => { setTerminalEntries([]); setCommandError(null); }} disabled={commandMutation.isPending}>
                  <Trash2 aria-hidden="true" size={14} /> Limpiar salida
                </button>
              )}
            </div>
            {commandError && <p className="system-inline-error" role="alert">{commandError}</p>}
            {terminalEntries.length > 0 ? <div className="system-terminal-output" aria-label="Historial de comandos">
              {terminalEntries.map(entry => <article className={`system-terminal-entry${entry.failed ? ' is-error' : ''}`} key={entry.id}>
                <div className="system-terminal-entry-head">
                  <code className="system-terminal-command">$ {entry.command}</code>
                  <button className="system-terminal-copy" type="button" onClick={() => void copyText(entry.command)}>Copiar</button>
                </div>
                {entry.replies.length === 0 ? <p className="system-terminal-empty">(sin respuesta)</p> : entry.replies.map((reply, index) => (
                  <div className="system-terminal-reply" key={`${entry.id}-${index}`}>
                    {reply.type === 'document' ? <>
                      <button className="system-download-button" type="button" onClick={() => downloadReply(reply)}><Download aria-hidden="true" size={14} /> Descargar {reply.fileName || 'archivo'}</button>
                      {reply.caption && <p>{reply.caption.slice(0, 1000)}</p>}
                    </> : <>
                      <pre>{(reply.text || JSON.stringify(reply)).slice(0, 20_000)}</pre>
                      <button className="system-terminal-copy" type="button" onClick={() => void copyText(reply.text || '')}>Copiar</button>
                    </>}
                  </div>
                ))}
              </article>)}
            </div> : <p className="system-terminal-empty">La salida de la consola se conserva en esta vista mientras permanezca abierta.</p>}
          </section>

          <section className="system-section" aria-labelledby="system-logs-title">
            <div className="system-section-heading">
              <div><p className="eyebrow"><ScrollText aria-hidden="true" size={13} /> Registros</p><h2 id="system-logs-title">Logs en vivo</h2></div>
            </div>
            <div className="system-log-toolbar">
              <label><span>Proceso</span><select value={logComponent} onChange={event => {
                setLogs([]); setLogComponent(event.currentTarget.value as SystemComponent); setLogStatus('Conectando…');
              }}>
                <option value="gateway">Gateway</option><option value="brain">Brain</option>
              </select></label>
              <label><span>Nivel</span><select value={logLevel} onChange={event => setLogLevel(event.currentTarget.value)}>
                <option value="all">Todos</option><option value="info">Info y superiores</option><option value="warn">Warn y superiores</option><option value="error">Solo errores</option>
              </select></label>
              <span className="system-log-status" role="status">{logStatus}</span>
              <div className="system-log-actions">
                <button className="system-secondary-button" type="button" onClick={() => {
                  if (logsPaused) setLogs([]);
                  setLogsPaused(value => !value);
                }}>{logsPaused ? <Play aria-hidden="true" size={14} /> : <Pause aria-hidden="true" size={14} />}{logsPaused ? 'Reanudar' : 'Pausar'}</button>
                <button className="system-secondary-button" type="button" onClick={confirmClearLogs} disabled={logClearMutation.isPending}>
                  <Trash2 aria-hidden="true" size={14} /> {logClearMutation.isPending ? 'Limpiando…' : 'Limpiar archivo activo'}
                </button>
              </div>
            </div>
            {logNotice && <p className="system-feedback" role="status">{logNotice}</p>}
            <div className="system-log-box" role="log" tabIndex={0} aria-label={`Logs del ${logComponent === 'brain' ? 'Brain' : 'Gateway'}`} aria-live="off" ref={logBox}
              onScroll={event => {
                const element = event.currentTarget;
                stickToBottom.current = element.scrollTop + element.clientHeight >= element.scrollHeight - 40;
              }}>
              {visibleLogs.length ? visibleLogsWithDate.map(({ line, showDate }) => (
                <Fragment key={line.id}>
                  {showDate && <h3 className="system-log-date">{line.date}</h3>}
                  <div className={`system-log-line lv-${line.level}`}>
                    <time>{line.time}</time>{line.category && <code>[{line.category}]</code>}<span>{line.message}</span>
                  </div>
                </Fragment>
              )) : <p className="system-log-empty">{logsPaused ? 'Logs en pausa.' : 'Esperando líneas de log…'}</p>}
            </div>
          </section>

          <section className="system-section" aria-labelledby="system-maintenance-title">
            <div className="system-section-heading">
              <div><p className="eyebrow"><HardDrive aria-hidden="true" size={13} /> Mantenimiento</p><h2 id="system-maintenance-title">Acciones de operación</h2></div>
            </div>
            <div className="system-maintenance-grid">
              <article className="system-maintenance-card">
                <h3>Sesión de WhatsApp</h3>
                <p>Borra solo las credenciales de WhatsApp y reinicia el gateway. Después tendrás que vincular el dispositivo de nuevo.</p>
                <button className="system-danger-button" type="button" onClick={requestSessionReset} disabled={sessionResetMutation.isPending}>
                  <RotateCcw aria-hidden="true" size={14} /> {sessionResetMutation.isPending ? 'Solicitando…' : 'Resetear sesión'}
                </button>
              </article>
              <article className="system-maintenance-card">
                <h3>Gateway</h3>
                <p>Reinicia el proceso sin borrar la sesión de WhatsApp ni el archivo operativo.</p>
                <button className="system-secondary-button" type="button" onClick={requestGatewayRestart} disabled={restartMutation.isPending}>
                  <Power aria-hidden="true" size={14} /> {restartMutation.isPending ? 'Solicitando…' : 'Reiniciar gateway'}
                </button>
              </article>
              <article className="system-maintenance-card is-destructive">
                <h3>Reset limpio de fábrica</h3>
                <p>Deshabilitado temporalmente por seguridad. No se ha borrado ningún dato.</p>
                <button className="system-danger-button" type="button" onClick={openFactoryReset} disabled={true}>
                  <Trash2 aria-hidden="true" size={14} /> Reset de fábrica deshabilitado
                </button>
              </article>
            </div>
          </section>
        </>
      )}

      {factoryStep !== 'closed' && (
        <FactoryResetModal
          step={factoryStep}
          seconds={factorySeconds}
          word={factoryWord}
          onWordChange={setFactoryWord}
          wordInputRef={factoryWordInput}
          confirmationMatches={cleanConfirmationMatches}
          submitting={factoryMutation.isPending}
          onExecute={executeFactoryReset}
          onClose={closeFactoryReset}
          onReviewStatus={() => { setFactoryStep('closed'); void statusQuery.refetch(); }}
        />
      )}
    </section>
  );
}
