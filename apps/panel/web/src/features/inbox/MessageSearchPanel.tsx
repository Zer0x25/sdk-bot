import { Search } from 'lucide-react';
import type { MessageSearchHit } from './api';
import { ErrorPanel } from './ErrorPanel';
import { authorNames, formatSearchTime } from './threadFormat';

interface MessageSearchPanelProps {
  input: string;
  term: string;
  loading: boolean;
  error: Error | null;
  hits: MessageSearchHit[];
  hasMore: boolean;
  loadingMore: boolean;
  onInputChange(value: string): void;
  onRetry(): void;
  onLoadMore(): void;
}

// Search-within-conversation panel. Presentational; state lives in the thread.
export function MessageSearchPanel({
  input, term, loading, error, hits, hasMore, loadingMore,
  onInputChange, onRetry, onLoadMore
}: MessageSearchPanelProps) {
  return (
    <section className="thread-search-panel" role="search" aria-label="Buscar mensajes de esta conversación">
      <label className="thread-search-field" htmlFor="thread-message-search">
        <Search aria-hidden="true" size={16} />
        <input id="thread-message-search" type="search" maxLength={256} value={input}
          placeholder="Buscar palabras en este chat" onChange={event => onInputChange(event.target.value)} />
        {input && <button className="text-button" type="button" onClick={() => onInputChange('')}>Limpiar</button>}
      </label>
      {input.trim().length > 0 && input.trim() !== term && (
        <p className="thread-search-hint" role="status">Preparando búsqueda…</p>
      )}
      {term && input.trim() === term && (
        <>
          {loading && <p className="thread-search-hint" role="status">Buscando mensajes…</p>}
          {error && <ErrorPanel error={error} onRetry={onRetry} title="No se pudo buscar" />}
          {!loading && !error && hits.length === 0 && (
            <p className="thread-search-hint" role="status">No hay mensajes que coincidan.</p>
          )}
          {hits.length > 0 && (
            <ul className="thread-search-results" aria-label="Coincidencias">
              {hits.map(hit => (
                <li key={hit.message.id}>
                  <span className="thread-search-meta">{authorNames[hit.message.authorKind]} · {formatSearchTime(hit.message.occurredAt)}</span>
                  <p>{hit.snippet}</p>
                </li>
              ))}
            </ul>
          )}
          {hasMore && (
            <button className="text-button thread-search-more" type="button" disabled={loadingMore}
              onClick={onLoadMore}>
              {loadingMore ? 'Cargando…' : 'Cargar más resultados'}
            </button>
          )}
        </>
      )}
    </section>
  );
}