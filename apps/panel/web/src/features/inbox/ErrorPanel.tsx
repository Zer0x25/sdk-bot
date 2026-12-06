import { PanelApiError } from './api';

// Inline retry/error block used across the thread. Presentational.
export function ErrorPanel({ error, onRetry, title }: { error: Error; onRetry(): void; title: string }) {
  const expired = error instanceof PanelApiError && (error.code === 'CURSOR_EXPIRED' || error.code === 'DATA_EPOCH_MISMATCH');
  return (
    <div className="thread-message-state" role="alert">
      <h3>{title}</h3>
      <p>{error.message}</p>
      <button className="text-button" type="button" onClick={onRetry}>{expired ? 'Actualizar' : 'Volver a intentar'}</button>
    </div>
  );
}