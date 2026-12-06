import { Database, Trash2, X } from 'lucide-react';
import type { RefObject } from 'react';
import type { FactoryStep } from './systemFormat';

interface FactoryResetModalProps {
  step: FactoryStep;
  seconds: number;
  word: string;
  onWordChange: (value: string) => void;
  wordInputRef: RefObject<HTMLInputElement | null>;
  confirmationMatches: boolean;
  submitting: boolean;
  onExecute: () => void;
  onClose: () => void;
  onReviewStatus: () => void;
}

// Destructive "clean factory reset" dialog. Presentational: all state and
// side effects live in SystemPage; this only renders the current step.
export function FactoryResetModal({
  step, seconds, word, onWordChange, wordInputRef, confirmationMatches,
  submitting, onExecute, onClose, onReviewStatus
}: FactoryResetModalProps) {
  return (
    <div className="system-modal-back">
      <section className="system-factory-modal" role="dialog" aria-modal="true" aria-labelledby="factory-reset-title" aria-describedby="factory-reset-description">
        <div className="system-factory-heading"><div><p className="eyebrow"><Database aria-hidden="true" size={13} /> Acción destructiva</p><h2 id="factory-reset-title">Reset limpio de fábrica</h2></div>
          {step !== 'submitting' && step !== 'uncertain' && <button className="system-icon-button" type="button" aria-label="Cancelar reset limpio" onClick={onClose}><X aria-hidden="true" size={17} /></button>}
        </div>
        <div id="factory-reset-description">
          <p>Se eliminarán los datos operativos antes de reiniciar:</p>
          <ul>
            <li>Sesión y credenciales vinculadas de WhatsApp.</li>
            <li>Agenda, configuración, broadcasts y cola de mensajes.</li>
            <li>Historial de conversaciones y archivos de SQLite asociados.</li>
            <li>Memoria del brain, logs de Gateway/Brain y locks runtime.</li>
          </ul>
          <p className="system-factory-preserved">Los perfiles Markdown se conservan. El modo global vuelve a <code>ignored_all</code>.</p>
        </div>
        {step === 'reading' && <p className="system-factory-countdown" role="status">Lee el alcance completo. Podrás escribir la palabra en {seconds} s.</p>}
        {step === 'writing' && <div className="system-factory-write">
          <label htmlFor="factory-reset-word">Escribe <code>BORRAR-TODO</code> en los próximos {seconds} s</label>
          <input id="factory-reset-word" ref={wordInputRef} value={word} onChange={event => onWordChange(event.currentTarget.value)} autoComplete="off" />
          <p className="system-help">La confirmación distingue esta operación de un simple reinicio. Si el tiempo vence, no se enviará el reset.</p>
          <button className="system-danger-button" type="button" onClick={onExecute} disabled={!confirmationMatches || submitting}>
            <Trash2 aria-hidden="true" size={14} /> Ejecutar reset limpio
          </button>
        </div>}
        {step === 'submitting' && <p className="system-factory-countdown" role="status">Enviando una sola solicitud de reset…</p>}
        {step === 'uncertain' && <div className="system-factory-uncertain" role="alert">
          <p>El resultado no está confirmado. No envíes otra solicitud hasta verificar el estado del sistema.</p>
          <button className="system-secondary-button" type="button" onClick={onReviewStatus}>Cerrar y revisar estado</button>
        </div>}
        {step !== 'submitting' && step !== 'uncertain' && <button className="system-secondary-button" type="button" onClick={onClose}>Cancelar</button>}
      </section>
    </div>
  );
}