import type { Contract } from '@sdk-bot/contracts';
import { RefreshCw, ShieldAlert } from 'lucide-react';

type RecoveryStatus = Contract<'ResetRecoveryStatus'>;

export function SystemRecovery({ recovery, refreshing, refreshFailed, onRefresh }: {
  recovery: RecoveryStatus;
  refreshing: boolean;
  refreshFailed: boolean;
  onRefresh: () => void;
}) {
  return (
    <section className="system-page" aria-labelledby="system-recovery-title">
      <header className="system-header">
        <div>
          <h1 id="system-recovery-title">Sistema</h1>
          <p className="system-subtitle">Diagnóstico del Gateway</p>
        </div>
      </header>
      <section className="system-section" aria-labelledby="gateway-recovery-title">
        <div className="system-section-heading">
          <h2 id="gateway-recovery-title"><ShieldAlert aria-hidden="true" size={18} /> Gateway en recuperación</h2>
        </div>
        <p role="status">Las acciones y la conexión de canales están bloqueadas.</p>
        <dl className="system-recovery-details">
          <div><dt>Fase del journal</dt><dd><code>{recovery.phase ?? 'Sin fase disponible'}</code></dd></div>
          <div><dt>ID del reset</dt><dd><code>{recovery.resetId ?? 'Sin ID disponible'}</code></dd></div>
          <div><dt>Purga de memoria</dt><dd>{recovery.purged === true ? 'Confirmada' : recovery.purged === false ? 'Sin iniciar' : 'Sin confirmar'}</dd></div>
          <div><dt>Código</dt><dd><code>{recovery.code}</code></dd></div>
        </dl>
        {refreshFailed && <p role="alert">No se pudo actualizar el diagnóstico.</p>}
        <button className="system-secondary-button" type="button" onClick={onRefresh} aria-disabled={refreshing}>
          <RefreshCw aria-hidden="true" size={14} /> {refreshing ? 'Actualizando…' : 'Actualizar diagnóstico'}
        </button>
      </section>
    </section>
  );
}
