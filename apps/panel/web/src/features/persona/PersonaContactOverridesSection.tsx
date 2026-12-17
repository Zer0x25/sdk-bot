import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Save, SlidersHorizontal, Trash2 } from 'lucide-react';
import {
  PersonaApiError,
  deletePersonaContactOverride,
  getPersonaContactOverrideAudit,
  getPersonaContactOverrides,
  putPersonaContactOverride,
  type PersonaContactOverride,
  type PersonaContactOverridesResponse
} from './api';
import { disclosureLabel, strictnessLabel } from './personaFormat';
import { getConversations } from '../inbox/api';

const CONTACT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function PersonaContactOverridesSection({ canManage, overridesEnabled }: {
  canManage: boolean;
  overridesEnabled: boolean;
}) {
  const queryClient = useQueryClient();
  const overridesQuery = useQuery({
    queryKey: ['persona', 'contact-overrides'],
    queryFn: ({ signal }) => getPersonaContactOverrides(signal),
    enabled: canManage,
    staleTime: 5_000,
    refetchOnWindowFocus: true
  });
  const auditQuery = useQuery({
    queryKey: ['persona', 'contact-overrides', 'audit'],
    queryFn: ({ signal }) => getPersonaContactOverrideAudit(signal),
    enabled: canManage,
    staleTime: 5_000
  });
  const conversationsQuery = useQuery({
    queryKey: ['persona', 'contact-options'],
    queryFn: ({ signal }) => getConversations({}, signal),
    enabled: canManage,
    staleTime: 30_000
  });

  const [contactId, setContactId] = useState('');
  const [guardStrictness, setGuardStrictness] = useState('');
  const [disclosure, setDisclosure] = useState('');
  const [note, setNote] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState(false);

  const data = overridesQuery.data;
  const items = data?.items ?? [];
  const options = Array.from(new Map(
    (conversationsQuery.data?.items ?? []).flatMap(item => {
      const candidate = item as { contactId?: string; displayName?: string };
      return candidate.contactId ? [[candidate.contactId, candidate.displayName ?? candidate.contactId] as const] : [];
    })
  ).entries());
  const nameByContactId = new Map(options);
  const selectedContactName = nameByContactId.get(contactId.trim());

  function applyResponse(result: PersonaContactOverridesResponse) {
    queryClient.setQueryData(['persona', 'contact-overrides'], result);
    void queryClient.invalidateQueries({ queryKey: ['persona', 'contact-overrides', 'audit'] });
  }

  const saveMutation = useMutation({
    mutationFn: (variables: {
      contactId: string;
      guardStrictness: string;
      disclosure: string;
      note: string;
      expectedVersion: number;
    }) => putPersonaContactOverride(variables.contactId, {
      expectedVersion: variables.expectedVersion,
      guardStrictness: variables.guardStrictness ? variables.guardStrictness as 'low' | 'medium' | 'high' : null,
      disclosure: variables.disclosure
        ? variables.disclosure as 'always' | 'on_direct_question' | 'never_except_safety'
        : null,
      note: variables.note || null
    }),
    onSuccess: result => {
      applyResponse(result);
      setFeedback(`Override guardado. Documento en versión ${result.version}.`);
      setFeedbackError(false);
      setContactId('');
      setGuardStrictness('');
      setDisclosure('');
      setNote('');
    },
    onError: async (error: unknown) => {
      if (error instanceof PersonaApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['persona', 'contact-overrides'] });
        setFeedback('Los overrides cambiaron mientras guardabas. Se recargó la versión actual.');
      } else {
        setFeedback(error instanceof Error ? error.message : 'No se pudo guardar el override.');
      }
      setFeedbackError(true);
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (variables: { contactId: string; expectedVersion: number }) =>
      deletePersonaContactOverride(variables.contactId, variables.expectedVersion),
    onSuccess: result => {
      applyResponse(result);
      setFeedback(`Override eliminado. Documento en versión ${result.version}.`);
      setFeedbackError(false);
    },
    onError: async (error: unknown) => {
      if (error instanceof PersonaApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['persona', 'contact-overrides'] });
      }
      setFeedback(error instanceof Error ? error.message : 'No se pudo eliminar el override.');
      setFeedbackError(true);
    }
  });

  function editOverride(item: PersonaContactOverride) {
    setContactId(item.contactId);
    setGuardStrictness(item.guardStrictness ?? '');
    setDisclosure(item.disclosure ?? '');
    setNote(item.note ?? '');
    setFeedback(null);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveMutation.isPending || !overridesEnabled) return;
    const trimmedId = contactId.trim();
    if (!CONTACT_ID_PATTERN.test(trimmedId)) {
      setFeedback('Indica el ID canónico del contacto (UUID en minúsculas).');
      setFeedbackError(true);
      return;
    }
    if (!guardStrictness && !disclosure) {
      setFeedback('Elige al menos estrictez de guardia o divulgación para el contacto.');
      setFeedbackError(true);
      return;
    }
    saveMutation.mutate({
      contactId: trimmedId,
      guardStrictness,
      disclosure,
      note: note.trim(),
      expectedVersion: data?.version ?? 1
    });
  }

  function removeOverride(item: PersonaContactOverride) {
    if (deleteMutation.isPending) return;
    deleteMutation.mutate({ contactId: item.contactId, expectedVersion: data?.version ?? 1 });
  }

  const pending = saveMutation.isPending || deleteMutation.isPending;

  return (
    <section className="system-section" id="persona-overrides" aria-labelledby="persona-contact-overrides-title">
      <div className="system-section-heading">
        <div>
          <p className="eyebrow"><SlidersHorizontal aria-hidden="true" size={13} /> Overrides por contacto</p>
          <h2 id="persona-contact-overrides-title">Ajustes de guardia y divulgación por contacto</h2>
          <p className="settings-summary">
            Solo se permiten <code>guardStrictness</code> y <code>disclosure</code> por contacto canónico en turnos archivados.
            Quedan guardados con versión y auditoría, pero solo se aplican si el interruptor global «Permitir overrides por contacto» está activado.
          </p>
        </div>
        <button className="system-secondary-button" type="button"
          onClick={() => { void overridesQuery.refetch(); void auditQuery.refetch(); }}
          disabled={overridesQuery.isFetching || auditQuery.isFetching}>
          <RefreshCw aria-hidden="true" size={14} /> {overridesQuery.isFetching ? 'Actualizando…' : 'Actualizar overrides'}
        </button>
      </div>

      {!overridesEnabled && (
        <div className="system-readonly" role="note">
          <SlidersHorizontal aria-hidden="true" size={20} />
          <div>
            <h3>Overrides por contacto desactivados</h3>
            <p>Activa «Permitir overrides por contacto» en la política y guarda para que estos ajustes se apliquen. Los overrides guardados se conservan.</p>
          </div>
        </div>
      )}
      {feedback && <p className={`system-feedback${feedbackError ? ' is-error' : ''}`} role={feedbackError ? 'alert' : 'status'}>{feedback}</p>}
      {overridesQuery.isError && <p className="system-inline-error" role="alert">No se pudieron cargar los overrides por contacto.</p>}

      <form onSubmit={submit}>
        <div className="settings-grid">
          <div className="settings-row">
            <div className="settings-row-head">
              <label id="persona-contact-id-label" htmlFor="persona-contact-id" className="settings-label">ID de contacto (UUID)</label>
            </div>
            <div className="settings-control">
              <input id="persona-contact-id" list="persona-contact-options" value={contactId}
                placeholder="00000000-0000-4000-8000-000000000000" disabled={pending || !overridesEnabled}
                onChange={event => { setContactId(event.currentTarget.value); setFeedback(null); }} />
              <datalist id="persona-contact-options">
                {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </datalist>
              {selectedContactName && <span className="settings-hint">Contacto: {selectedContactName}</span>}
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-row-head">
              <label id="persona-contact-strictness-label" htmlFor="persona-contact-strictness" className="settings-label">Estrictez para el contacto</label>
            </div>
            <div className="settings-control">
              <select id="persona-contact-strictness" value={guardStrictness} disabled={pending || !overridesEnabled}
                onChange={event => { setGuardStrictness(event.currentTarget.value); setFeedback(null); }}>
                <option value="">Heredar del perfil/política</option>
                <option value="low">Baja</option>
                <option value="medium">Media</option>
                <option value="high">Alta</option>
              </select>
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-row-head">
              <label id="persona-contact-disclosure-label" htmlFor="persona-contact-disclosure" className="settings-label">Divulgación para el contacto</label>
            </div>
            <div className="settings-control">
              <select id="persona-contact-disclosure" value={disclosure} disabled={pending || !overridesEnabled}
                onChange={event => { setDisclosure(event.currentTarget.value); setFeedback(null); }}>
                <option value="">Heredar del perfil/política</option>
                <option value="always">Siempre</option>
                <option value="on_direct_question">Si preguntan directamente</option>
                <option value="never_except_safety">Nunca, salvo seguridad</option>
              </select>
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-row-head">
              <label id="persona-contact-note-label" htmlFor="persona-contact-note" className="settings-label">Nota del override</label>
            </div>
            <div className="settings-control">
              <input id="persona-contact-note" value={note} maxLength={200} disabled={pending || !overridesEnabled}
                onChange={event => { setNote(event.currentTarget.value); setFeedback(null); }} />
            </div>
          </div>
        </div>
        <div className="settings-save-actions">
          <span className="settings-save-count">Documento en versión {data?.version ?? 1}</span>
          <button className="system-primary-button" type="submit" disabled={pending || !overridesEnabled}>
            <Save aria-hidden="true" size={14} /> {saveMutation.isPending ? 'Guardando…' : 'Guardar override'}
          </button>
        </div>
      </form>

      <h3>Overrides guardados</h3>
      {overridesQuery.isPending && <p className="system-help">Cargando overrides…</p>}
      {overridesQuery.isSuccess && items.length === 0 && (
        <p className="system-help">No hay overrides por contacto guardados.</p>
      )}
      {items.length > 0 && (
        <ul className="guard-event-list">
          {items.map(item => (
            <li className="guard-event" key={item.contactId}>
              <div className="guard-event-head">
                <strong>{nameByContactId.get(item.contactId) ?? `Contacto ${item.contactId.slice(0, 8)}…`}</strong>
                <code className="guard-rule">{item.contactId}</code>
                <span className="guard-tag">Estrictez: {item.guardStrictness ? strictnessLabel(item.guardStrictness) : 'Heredar'}</span>
                <span className="guard-tag">Divulgación: {item.disclosure ? disclosureLabel(item.disclosure) : 'Heredar'}</span>
                <button className="system-secondary-button" type="button" onClick={() => editOverride(item)}
                  disabled={pending || !overridesEnabled}>Editar</button>
                <button className="system-secondary-button" type="button" onClick={() => removeOverride(item)}
                  disabled={pending}
                  title={overridesEnabled ? undefined : 'Eliminar funciona aunque los overrides estén desactivados.'}>
                  <Trash2 aria-hidden="true" size={13} /> Eliminar override
                </button>
              </div>
              {item.note && <p className="guard-event-excerpt">{item.note}</p>}
            </li>
          ))}
        </ul>
      )}

      <h3>Auditoría de overrides</h3>
      {auditQuery.isSuccess && auditQuery.data.items.length === 0 && (
        <p className="system-help">Sin movimientos de overrides registrados.</p>
      )}
      {auditQuery.isSuccess && auditQuery.data.items.length > 0 && (
        <ul className="settings-audit">
          {[...auditQuery.data.items].reverse().slice(0, 10).map((entry, index) => (
            <li key={`${entry.requestId}-${entry.contactId}-${index}`}>
              <code>{entry.action === 'remove' ? 'Baja' : 'Alta/cambio'}</code>
              <span>{entry.contactId} · {new Date(entry.timestamp).toLocaleString('es-CL')}</span>
              <span className="settings-audit-action">v{entry.version}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
