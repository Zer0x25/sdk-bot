import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, RefreshCw } from 'lucide-react';
import { getPersonaAnalytics } from './api';
import { guardCategoryLabel } from './personaFormat';

export function PersonaAnalyticsSection({ canManage }: { canManage: boolean }) {
  const [days, setDays] = useState(30);
  const analyticsQuery = useQuery({
    queryKey: ['persona', 'analytics', days],
    queryFn: ({ signal }) => getPersonaAnalytics(days, signal),
    enabled: canManage,
    staleTime: 10_000,
    refetchOnWindowFocus: true
  });

  const data = analyticsQuery.data;
  const ooc = data ? data.total - data.allow : 0;

  return (
    <section className="system-section" id="persona-analytics" aria-labelledby="persona-analytics-title">
      <div className="system-section-heading">
        <div>
          <p className="eyebrow"><BarChart3 aria-hidden="true" size={13} /> Analítica</p>
          <h2 id="persona-analytics-title">Analítica avanzada de guardia</h2>
          <p className="settings-summary">
            Evolución por periodo, perfiles y categorías, con tasa de falsos positivos, handoffs, bloqueos, uso del clasificador y latencia.
          </p>
        </div>
        <div className="settings-save-actions">
          <label htmlFor="persona-analytics-days" className="settings-label">Periodo de analítica</label>
          <select id="persona-analytics-days" value={days}
            onChange={event => setDays(Number(event.currentTarget.value))}>
            <option value={7}>Últimos 7 días</option>
            <option value={30}>Últimos 30 días</option>
            <option value={90}>Últimos 90 días</option>
          </select>
          <button className="system-secondary-button" type="button" onClick={() => void analyticsQuery.refetch()}
            disabled={analyticsQuery.isFetching}>
            <RefreshCw aria-hidden="true" size={14} /> {analyticsQuery.isFetching ? 'Actualizando…' : 'Actualizar analítica'}
          </button>
        </div>
      </div>

      {analyticsQuery.isPending && <p className="system-help">Cargando analítica…</p>}
      {analyticsQuery.isError && <p className="system-inline-error" role="alert">No se pudo cargar la analítica de guardia.</p>}
      {data && (
        <>
          <div className="guard-stats" aria-label="Métricas avanzadas de guardia">
            <div className="guard-stat"><span>Casos evaluados</span><strong>{data.total}</strong></div>
            <div className="guard-stat"><span>Permitidas</span><strong>{data.allow}</strong></div>
            <div className="guard-stat"><span>OOC detectadas</span><strong>{ooc}</strong></div>
            <div className="guard-stat"><span>Reescritas / regeneradas</span><strong>{data.rewritten} / {data.regenerated}</strong></div>
            <div className="guard-stat"><span>Respaldo</span><strong>{data.fallback}</strong></div>
            <div className="guard-stat"><span>Handoff</span><strong>{data.handoff}</strong></div>
            <div className="guard-stat"><span>Bloqueadas</span><strong>{data.blocked}</strong></div>
            <div className="guard-stat"><span>Falsos positivos</span><strong>{data.falsePositiveReported} ({Math.round(data.falsePositiveRate * 100)}%)</strong></div>
            <div className="guard-stat"><span>Latencia p50 / p95 (periodo)</span><strong>p50 {data.latencyP50Ms ?? '—'} · p95 {data.latencyP95Ms ?? '—'} ms</strong></div>
            <div className="guard-stat"><span>Clasificador (modelo / reglas / off)</span><strong>{data.classifierModel} / {data.classifierDeterministic} / {data.classifierOff}</strong></div>
            <div className="guard-stat"><span>Fallos del clasificador</span><strong>{data.classifierFailed}</strong></div>
            <div className="guard-stat"><span>Enforce / sombra</span><strong>{data.enforced} / {data.shadow}</strong></div>
          </div>
          <p className="guard-stat-note">
            Periodo: {data.days} días · {new Date(data.from).toLocaleString('es-CL')} → {new Date(data.to).toLocaleString('es-CL')}
          </p>

          <details className="persona-disclosure">
            <summary>Evolución diaria ({data.byDay.length} día(s))</summary>
          {data.byDay.length === 0 ? <p className="system-help">Sin eventos de guardia en el periodo.</p> : (
            <div className="guard-events">
              <table className="settings-audit" aria-label="Evolución diaria de guardia">
                <thead>
                  <tr>
                    <th>Día</th><th>Total</th><th>Permitidas</th><th>Regeneradas</th>
                    <th>Respaldo</th><th>Handoff</th><th>Bloqueadas</th><th>Falsos positivos</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byDay.map(day => (
                    <tr key={day.date}>
                      <td><code>{day.date}</code></td>
                      <td>{day.total}</td>
                      <td>{day.allow}</td>
                      <td>{day.regenerated + day.rewritten}</td>
                      <td>{day.fallback}</td>
                      <td>{day.handoff}</td>
                      <td>{day.blocked}</td>
                      <td>{day.falsePositive}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </details>

          <h3>Por perfil</h3>
          {data.byProfile.length === 0 ? <p className="system-help">Sin perfiles con actividad en el periodo.</p> : (
            <ul className="guard-event-list">
              {data.byProfile.map(profile => (
                <li className="guard-event" key={profile.profileKey}>
                  <div className="guard-event-head">
                    <strong>{profile.profileKey}</strong>
                    <span className="guard-event-meta">
                      {profile.total} evaluaciones · {profile.handoff} handoff · {profile.blocked} bloqueadas ·
                      falsos positivos {profile.falsePositiveReported} ({Math.round(profile.falsePositiveRate * 100)}%) ·
                      p95 {profile.latencyP95Ms ?? '—'} ms
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <h3>Categorías más frecuentes</h3>
          {data.topCategories.length === 0 ? <p className="system-help">Sin categorías detectadas en el periodo.</p> : (
            <div className="guard-tags">
              {data.topCategories.map(entry => (
                <span className="guard-tag" key={entry.category}>
                  {guardCategoryLabel(entry.category)} · {entry.count}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
