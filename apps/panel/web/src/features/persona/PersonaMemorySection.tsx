import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, RefreshCw, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { getAccounts } from '../inbox/api';
import {
  approvePersonaWikiProposal,
  createPersonaWikiFact,
  createPersonaWikiProposal,
  getPersonaCurationRuns,
  getPersonaWikiFacts,
  getPersonaWikiProposals,
  rejectPersonaWikiProposal,
  retractPersonaWikiFact,
  runPersonaCuration,
  type PersonaCurationRun,
  type PersonaWikiFact,
  type PersonaWikiProposal
} from './api';

type ProposalOrigin = 'owner_content' | 'conversation' | 'contact_promotion';

const ORIGIN_LABELS: Record<string, string> = {
  owner_content: 'Contenido del dueño',
  conversation: 'Conversación',
  contact_promotion: 'Promoción de contacto'
};

const STATUS_LABELS: Record<string, string> = {
  active: 'Activo',
  superseded: 'Reemplazado',
  retracted: 'Retractado',
  pending_review: 'Pendiente de revisión',
  approved: 'Aprobada',
  rejected: 'Rechazada'
};

function valueText(value: Record<string, string | number | boolean>): string {
  return Object.entries(value).map(([key, item]) => `${key}: ${String(item)}`).join(' · ');
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function PersonaMemorySection({ canManage, generalEnabled, curationEnabled }: {
  canManage: boolean;
  generalEnabled: boolean;
  curationEnabled: boolean;
}) {
  const queryClient = useQueryClient();
  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: ({ signal }) => getAccounts(signal),
    enabled: canManage,
    staleTime: 60_000
  });
  const accounts = accountsQuery.data?.items ?? [];
  const [accountId, setAccountId] = useState('');
  useEffect(() => {
    if (!accountId && accounts.length > 0) setAccountId(accounts[0].id);
  }, [accountId, accounts]);

  const factsQuery = useQuery({
    queryKey: ['persona', 'wiki', 'facts', accountId],
    queryFn: ({ signal }) => getPersonaWikiFacts({ accountId }, signal),
    enabled: canManage && Boolean(accountId),
    staleTime: 5_000
  });
  const proposalsQuery = useQuery({
    queryKey: ['persona', 'wiki', 'proposals', accountId],
    queryFn: ({ signal }) => getPersonaWikiProposals({ accountId, status: 'pending_review' }, signal),
    enabled: canManage && Boolean(accountId),
    staleTime: 5_000
  });
  const runsQuery = useQuery({
    queryKey: ['persona', 'curation', 'runs'],
    queryFn: ({ signal }) => getPersonaCurationRuns(10, signal),
    enabled: canManage,
    staleTime: 5_000
  });

  const [factCategory, setFactCategory] = useState('business');
  const [factKey, setFactKey] = useState('');
  const [factText, setFactText] = useState('');
  const [replaceActive, setReplaceActive] = useState(false);
  const [proposalCategory, setProposalCategory] = useState('business');
  const [proposalKey, setProposalKey] = useState('');
  const [proposalText, setProposalText] = useState('');
  const [proposalOrigin, setProposalOrigin] = useState<ProposalOrigin>('owner_content');
  const [proposalContact, setProposalContact] = useState('');
  const [proposalExcerpt, setProposalExcerpt] = useState('');
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState(false);

  function notify(message: string, error = false) {
    setFeedback(message);
    setFeedbackError(error);
  }

  const facts = factsQuery.data?.items ?? [];
  const activeFacts = facts.filter(fact => fact.status === 'active');
  const historicalFacts = facts.filter(fact => fact.status !== 'active');
  const activeConflict = activeFacts.find(fact =>
    fact.category === factCategory.trim() && fact.key === factKey.trim());

  const createFactMutation = useMutation({
    mutationFn: () => createPersonaWikiFact({
      accountId,
      category: factCategory.trim(),
      key: factKey.trim(),
      value: { text: factText.trim() },
      ...(activeConflict && replaceActive ? { supersedeFactId: activeConflict.factId } : {})
    }),
    onSuccess: async () => {
      setFactKey('');
      setFactText('');
      setReplaceActive(false);
      await queryClient.invalidateQueries({ queryKey: ['persona', 'wiki', 'facts', accountId] });
      notify('Hecho general guardado.');
    },
    onError: error => notify(errorText(error, 'No se pudo guardar el hecho general.'), true)
  });

  const retractMutation = useMutation({
    mutationFn: (fact: PersonaWikiFact) => retractPersonaWikiFact(fact.factId, accountId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['persona', 'wiki', 'facts', accountId] }),
        queryClient.invalidateQueries({ queryKey: ['persona', 'wiki', 'proposals', accountId] })
      ]);
      notify('Hecho general retractado; el historial se conserva.');
    },
    onError: error => notify(errorText(error, 'No se pudo retractar el hecho.'), true)
  });

  const createProposalMutation = useMutation({
    mutationFn: () => createPersonaWikiProposal({
      accountId,
      category: proposalCategory.trim(),
      key: proposalKey.trim(),
      value: { text: proposalText.trim() },
      origin: proposalOrigin,
      ...(proposalContact.trim() ? { sourceContactRef: proposalContact.trim() } : {}),
      ...(proposalExcerpt.trim() ? { sourceExcerpt: proposalExcerpt.trim() } : {})
    }),
    onSuccess: async () => {
      setProposalKey('');
      setProposalText('');
      setProposalContact('');
      setProposalExcerpt('');
      await queryClient.invalidateQueries({ queryKey: ['persona', 'wiki', 'proposals', accountId] });
      notify('Propuesta creada en revisión; no se publica ni se inyecta hasta aprobarla.');
    },
    onError: error => notify(errorText(error, 'No se pudo crear la propuesta.'), true)
  });

  const approveMutation = useMutation({
    mutationFn: (proposal: PersonaWikiProposal) => approvePersonaWikiProposal(proposal.proposalId, {
      accountId, confirmSanitized: true
    }),
    onSuccess: async (_result, proposal) => {
      setConfirmed(current => ({ ...current, [proposal.proposalId]: false }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['persona', 'wiki', 'proposals', accountId] }),
        queryClient.invalidateQueries({ queryKey: ['persona', 'wiki', 'facts', accountId] })
      ]);
      notify('Propuesta aprobada con confirmación de saneamiento y auditoría.');
    },
    onError: error => notify(errorText(error, 'No se pudo aprobar la propuesta.'), true)
  });

  const rejectMutation = useMutation({
    mutationFn: (proposal: PersonaWikiProposal) => rejectPersonaWikiProposal(proposal.proposalId, { accountId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['persona', 'wiki', 'proposals', accountId] });
      notify('Propuesta rechazada; queda fuera de la wiki activa.');
    },
    onError: error => notify(errorText(error, 'No se pudo rechazar la propuesta.'), true)
  });

  const curationMutation = useMutation({
    mutationFn: (dryRun: boolean) => runPersonaCuration(dryRun),
    onSuccess: async (run: PersonaCurationRun) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['persona', 'curation', 'runs'] }),
        queryClient.invalidateQueries({ queryKey: ['persona', 'wiki', 'facts', accountId] }),
        queryClient.invalidateQueries({ queryKey: ['persona', 'wiki', 'proposals', accountId] })
      ]);
      const action = run.mode === 'dry_run' ? 'Simulación' : 'Curación';
      notify(`${action}: ${run.contactFactsPruned} hechos de contacto, ${run.generalFactsPruned} generales y ${run.rejectedProposalsPruned} propuestas rechazadas.`);
    },
    onError: error => notify(errorText(error, 'No se pudo ejecutar la curación.'), true)
  });

  function refreshMemory() {
    void factsQuery.refetch();
    void proposalsQuery.refetch();
    void runsQuery.refetch();
  }

  function submitFact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!accountId || createFactMutation.isPending) return;
    if (!factCategory.trim() || !factKey.trim() || !factText.trim()) {
      notify('Completa categoría, clave y valor del hecho.', true);
      return;
    }
    if (activeConflict && !replaceActive) {
      notify('Ya existe un hecho activo para esa clave; marca la confirmación de reemplazo.', true);
      return;
    }
    createFactMutation.mutate();
  }

  function submitProposal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!accountId || createProposalMutation.isPending) return;
    if (!proposalCategory.trim() || !proposalKey.trim() || !proposalText.trim()) {
      notify('Completa categoría, clave y valor de la propuesta.', true);
      return;
    }
    if (proposalOrigin === 'contact_promotion' && !proposalContact.trim()) {
      notify('La promoción de contacto requiere el identificador del contacto de origen.', true);
      return;
    }
    createProposalMutation.mutate();
  }

  if (!canManage) return null;

  return (
    <section className="system-section" id="persona-memory" aria-labelledby="persona-memory-title">
      <div className="system-section-heading">
        <div>
          <p className="eyebrow"><Database aria-hidden="true" size={13} /> Memoria de la cuenta</p>
          <h2 id="persona-memory-title">Wiki general, propuestas y curación</h2>
          <p className="settings-summary">
            La wiki general solo inyecta hechos activos aprobados del dueño/negocio. Las propuestas quedan en revisión y la curación poda históricos vencidos con auditoría y dry-run.
            {factsQuery.data && proposalsQuery.data ? ` Activos: ${factsQuery.data.usage.active} · En revisión: ${proposalsQuery.data.items.length}.` : ''}
          </p>
        </div>
        <button className="system-secondary-button" type="button" onClick={refreshMemory}
          disabled={factsQuery.isFetching || proposalsQuery.isFetching || runsQuery.isFetching}>
          <RefreshCw aria-hidden="true" size={14} /> {factsQuery.isFetching || proposalsQuery.isFetching ? 'Actualizando…' : 'Actualizar memoria'}
        </button>
      </div>

      {feedback && <p className={`system-feedback${feedbackError ? ' is-error' : ''}`} role={feedbackError ? 'alert' : 'status'}>{feedback}</p>}

      {accountsQuery.isError && <p className="system-inline-error" role="alert">No se pudieron cargar las cuentas del archivo.</p>}
      {accountsQuery.isSuccess && accounts.length === 0 && (
        <p className="system-help">No hay cuentas registradas todavía; la wiki general se habilita cuando exista una cuenta con conversaciones.</p>
      )}
      {accounts.length > 0 && (
        <div className="guard-console">
          <label htmlFor="persona-memory-account">Cuenta</label>
          <select id="persona-memory-account" value={accountId} onChange={event => setAccountId(event.currentTarget.value)}>
            {accounts.map(account => (
              <option key={account.id} value={account.id}>{account.displayName} ({account.channel})</option>
            ))}
          </select>
          <p className="guard-stat-note">
            Wiki general: {generalEnabled ? 'activada (se inyecta en los turnos de esta cuenta)' : 'desactivada para inyección; puedes preparar hechos y aprobar propuestas'}.
          </p>
        </div>
      )}

      {accountId && (
        <>
          <div className="guard-console">
            <h3>Hechos activos e historial</h3>
            {factsQuery.isPending && <p className="system-help">Cargando wiki general…</p>}
            {factsQuery.isError && <p className="system-inline-error" role="alert">No se pudo cargar la wiki general.</p>}
            {factsQuery.isSuccess && (
              <p className="guard-stat-note">
                {factsQuery.data.usage.active} activo(s) · {factsQuery.data.usage.historical} histórico(s) · cuota {factsQuery.data.usage.quota}.
              </p>
            )}
            <form className="guard-console-form" onSubmit={submitFact}>
              <div className="guard-tags">
                <label htmlFor="persona-wiki-category">Categoría del hecho</label>
                <input id="persona-wiki-category" value={factCategory} onChange={event => setFactCategory(event.currentTarget.value)} />
                <label htmlFor="persona-wiki-key">Clave del hecho</label>
                <input id="persona-wiki-key" value={factKey} onChange={event => { setFactKey(event.currentTarget.value); setReplaceActive(false); }} />
              </div>
              <label htmlFor="persona-wiki-value">Valor del hecho general</label>
              <input id="persona-wiki-value" value={factText} onChange={event => setFactText(event.currentTarget.value)}
                placeholder="Ej.: Atendemos de lunes a viernes de 9 a 18." />
              {activeConflict && (
                <label className="settings-check" htmlFor="persona-wiki-replace">
                  <input id="persona-wiki-replace" type="checkbox" checked={replaceActive}
                    onChange={event => setReplaceActive(event.currentTarget.checked)} />
                  Reemplazar el hecho activo <code>{activeConflict.category}.{activeConflict.key}</code> (se conserva como historial)
                </label>
              )}
              <div className="guard-console-actions">
                <button className="system-primary-button" type="submit"
                  disabled={createFactMutation.isPending || (Boolean(activeConflict) && !replaceActive)}>
                  <Save aria-hidden="true" size={14} /> {createFactMutation.isPending ? 'Guardando…' : 'Guardar hecho general'}
                </button>
              </div>
            </form>

            {activeFacts.length === 0 && historicalFacts.length === 0 && (
              <p className="system-help">Todavía no hay hechos generales aprobados.</p>
            )}
            {activeFacts.length > 0 && (
              <ul className="guard-event-list" aria-label="Hechos generales activos">
                {activeFacts.map(fact => (
                  <li className="guard-event" key={fact.factId}>
                    <div className="guard-event-head">
                      <span className="guard-badge is-allow">Activo</span>
                      <strong>{fact.category}.{fact.key}</strong>
                      <span className="guard-event-meta">{fact.sourceKind} · {fact.approvedBy ?? fact.createdBy}</span>
                      <button className="system-secondary-button" type="button"
                        onClick={() => retractMutation.mutate(fact)} disabled={retractMutation.isPending}>
                        <Trash2 aria-hidden="true" size={13} /> Retirar
                      </button>
                    </div>
                    <p className="guard-event-excerpt">{valueText(fact.value)}</p>
                  </li>
                ))}
              </ul>
            )}
            {historicalFacts.length > 0 && (
              <details>
                <summary>Historial de hechos ({historicalFacts.length})</summary>
                <ul className="guard-event-list" aria-label="Historial de hechos generales">
                  {historicalFacts.map(fact => (
                    <li className="guard-event" key={fact.factId}>
                      <div className="guard-event-head">
                        <span className="guard-badge is-ooc">{STATUS_LABELS[fact.status] ?? fact.status}</span>
                        <strong>{fact.category}.{fact.key}</strong>
                        <span className="guard-event-meta">{fact.sourceKind} · {fact.updatedBy}</span>
                      </div>
                      <p className="guard-event-excerpt">{valueText(fact.value)}</p>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            <h3>Propuestas en revisión</h3>
            {proposalsQuery.isPending && <p className="system-help">Cargando propuestas…</p>}
            {proposalsQuery.isError && <p className="system-inline-error" role="alert">No se pudieron cargar las propuestas.</p>}
            {proposalsQuery.isSuccess && proposalsQuery.data.items.length === 0 && (
              <p className="system-help">No hay propuestas pendientes de revisión.</p>
            )}
            {proposalsQuery.isSuccess && proposalsQuery.data.items.length > 0 && (
              <ul className="guard-event-list" aria-label="Propuestas de wiki general">
                {proposalsQuery.data.items.map(proposal => (
                  <li className="guard-event" key={proposal.proposalId}>
                    <div className="guard-event-head">
                      <span className="guard-badge is-ooc">{STATUS_LABELS[proposal.status] ?? proposal.status}</span>
                      <strong>{proposal.category}.{proposal.key}</strong>
                      <span className="guard-event-meta">{ORIGIN_LABELS[proposal.origin] ?? proposal.origin} · {proposal.proposedBy}</span>
                      <time dateTime={proposal.createdAt}>{new Date(proposal.createdAt).toLocaleString('es-CL')}</time>
                    </div>
                    <p className="guard-event-excerpt">{valueText(proposal.value)}</p>
                    {proposal.sourceContactRef && <p className="guard-event-meta">Contacto de origen: <code>{proposal.sourceContactRef}</code></p>}
                    {proposal.sourceExcerpt && <p className="guard-event-meta">Extracto redactado: {proposal.sourceExcerpt}</p>}
                    {!proposal.sanitizationClean && (
                      <div className="guard-tags">
                        {proposal.sanitizationIssues.map(issue => (
                          <span className="guard-tag is-flagged" key={issue}>Revisar: {issue}</span>
                        ))}
                      </div>
                    )}
                    <label className="settings-check" htmlFor={`persona-proposal-confirm-${proposal.proposalId}`}>
                      <input id={`persona-proposal-confirm-${proposal.proposalId}`} type="checkbox"
                        checked={confirmed[proposal.proposalId] === true}
                        onChange={event => {
                          const checked = event.currentTarget.checked;
                          setConfirmed(current => ({ ...current, [proposal.proposalId]: checked }));
                        }} />
                      Confirmo la revisión, fuente y saneamiento de {proposal.category}.{proposal.key}
                    </label>
                    <div className="guard-console-actions">
                      <button className="system-primary-button" type="button"
                        disabled={!confirmed[proposal.proposalId] || approveMutation.isPending}
                        onClick={() => approveMutation.mutate(proposal)}>
                        <ShieldCheck aria-hidden="true" size={14} /> Aprobar propuesta
                      </button>
                      <button className="system-secondary-button" type="button"
                        disabled={rejectMutation.isPending}
                        onClick={() => rejectMutation.mutate(proposal)}>
                        Rechazar
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <details>
              <summary>Nueva propuesta</summary>
              <form className="guard-console-form" onSubmit={submitProposal}>
                <div className="guard-tags">
                  <label htmlFor="persona-proposal-category">Categoría de la propuesta</label>
                  <input id="persona-proposal-category" value={proposalCategory}
                    onChange={event => setProposalCategory(event.currentTarget.value)} />
                  <label htmlFor="persona-proposal-key">Clave de la propuesta</label>
                  <input id="persona-proposal-key" value={proposalKey}
                    onChange={event => setProposalKey(event.currentTarget.value)} />
                </div>
                <label htmlFor="persona-proposal-value">Valor propuesto</label>
                <input id="persona-proposal-value" value={proposalText}
                  onChange={event => setProposalText(event.currentTarget.value)} />
                <label htmlFor="persona-proposal-origin">Origen</label>
                <select id="persona-proposal-origin" value={proposalOrigin}
                  onChange={event => setProposalOrigin(event.currentTarget.value as ProposalOrigin)}>
                  <option value="owner_content">Contenido del dueño</option>
                  <option value="conversation">Conversación</option>
                  <option value="contact_promotion">Promoción de contacto</option>
                </select>
                <label htmlFor="persona-proposal-contact">Contacto de origen (solo promoción)</label>
                <input id="persona-proposal-contact" value={proposalContact}
                  onChange={event => setProposalContact(event.currentTarget.value)} placeholder="UUID del contacto" />
                <label htmlFor="persona-proposal-excerpt">Extracto de fuente (opcional, se redacta)</label>
                <input id="persona-proposal-excerpt" value={proposalExcerpt}
                  onChange={event => setProposalExcerpt(event.currentTarget.value)} />
                <div className="guard-console-actions">
                  <button className="system-secondary-button" type="submit" disabled={createProposalMutation.isPending}>
                    Crear propuesta
                  </button>
                </div>
              </form>
            </details>
          </div>
        </>
      )}

      <div className="guard-console" style={{ marginTop: 12 }}>
        <h3>Curación de memoria</h3>
        <p className="guard-stat-note">
          {curationEnabled
            ? 'Curación activada: poda hechos superseded/retracted y propuestas rechazadas vencidas según la retención configurada.'
            : 'Curación desactivada: actívala en los límites de persona para ejecutar simulaciones o poda.'}
        </p>
        <div className="guard-console-actions">
          <button className="system-secondary-button" type="button"
            disabled={!curationEnabled || curationMutation.isPending}
            onClick={() => curationMutation.mutate(true)}>
            Simular curación (dry-run)
          </button>
          <button className="system-primary-button" type="button"
            disabled={!curationEnabled || curationMutation.isPending}
            onClick={() => curationMutation.mutate(false)}>
            Ejecutar curación
          </button>
        </div>
        {runsQuery.isPending && <p className="system-help">Cargando historial de curación…</p>}
        {runsQuery.isError && <p className="system-inline-error" role="alert">No se pudo cargar el historial de curación.</p>}
        {runsQuery.isSuccess && runsQuery.data.items.length === 0 && (
          <p className="system-help">Todavía no hay ejecuciones de curación registradas.</p>
        )}
        {runsQuery.isSuccess && runsQuery.data.items.length > 0 && (
          <ul className="guard-event-list" aria-label="Historial de curación">
            {runsQuery.data.items.map(run => (
              <li className="guard-event" key={run.runId}>
                <div className="guard-event-head">
                  <span className={`guard-badge${run.mode === 'apply' ? ' is-allow' : ' is-ooc'}`}>
                    {run.mode === 'apply' ? 'Aplicada' : 'Simulación'}
                  </span>
                  <strong>{run.trigger}</strong>
                  <time dateTime={run.createdAt}>{new Date(run.createdAt).toLocaleString('es-CL')}</time>
                  <span className="guard-event-meta">
                    contacto {run.contactFactsPruned} · general {run.generalFactsPruned} · rechazadas {run.rejectedProposalsPruned} · retención {run.retentionDays}d
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
