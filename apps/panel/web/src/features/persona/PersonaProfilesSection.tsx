import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, RotateCcw, Save, UserRound } from 'lucide-react';
import {
  PersonaApiError,
  getPersonaProfiles,
  putPersonaProfileSidecar,
  rollbackPersonaProfileSidecar,
  type PersonaProfileEntry,
  type PersonaProfileSidecar
} from './api';
import { guardCategoryLabel } from './personaFormat';

const BLOCKED_CATEGORY_OPTIONS = [
  'ai_self_disclosure', 'system_meta', 'tool_error', 'identity_break',
  'capability_break', 'format_break', 'safety_refusal',
  'third_party_impersonation', 'high_stakes'
] as const;
const HARD_SAFETY_CATEGORIES = new Set(['third_party_impersonation', 'high_stakes']);

type ProfileForm = {
  mode: string;
  disclosure: string;
  displayName: string;
  relationship: string;
  voiceRegister: string;
  voiceBrevity: string;
  voiceEmojis: string;
  voiceSignature: string;
  voiceNotes: string;
  guardEnabled: string;
  guardStrictness: string;
  guardClassifier: string;
  guardMaxRegenerations: string;
  guardFallback: string;
  guardBlockedCategories: string[];
  fallbackToolError: string;
  fallbackIdentityBreak: string;
  fallbackHandoff: string;
  handoffMode: string;
  handoffNotifyAdmin: boolean;
};

const EMPTY_FORM: ProfileForm = {
  mode: '', disclosure: '', displayName: '', relationship: '',
  voiceRegister: '', voiceBrevity: '', voiceEmojis: '', voiceSignature: '', voiceNotes: '',
  guardEnabled: '', guardStrictness: '', guardClassifier: '', guardMaxRegenerations: '',
  guardFallback: '', guardBlockedCategories: [], fallbackToolError: '', fallbackIdentityBreak: '', fallbackHandoff: '',
  handoffMode: '', handoffNotifyAdmin: true
};

function formFromEntry(entry: PersonaProfileEntry | undefined): ProfileForm {
  if (!entry?.sidecar) return { ...EMPTY_FORM };
  const sidecar = entry.sidecar;
  const guard = sidecar.guard;
  const voice = sidecar.voice;
  const fallbacks = sidecar.fallbacks;
  const handoff = sidecar.handoff;
  return {
    mode: sidecar.mode ?? '',
    disclosure: sidecar.disclosure ?? '',
    displayName: sidecar.displayName ?? '',
    relationship: sidecar.relationship ?? '',
    voiceRegister: voice?.register ?? '',
    voiceBrevity: voice?.brevity ?? '',
    voiceEmojis: voice?.emojis ?? '',
    voiceSignature: voice?.signature ?? '',
    voiceNotes: voice?.notes ?? '',
    guardEnabled: guard?.enabled === undefined ? '' : guard.enabled ? 'true' : 'false',
    guardStrictness: guard?.strictness ?? '',
    guardClassifier: guard?.classifier ?? '',
    guardMaxRegenerations: guard?.maxRegenerations === undefined ? '' : String(guard.maxRegenerations),
    guardFallback: guard?.fallback ?? '',
    guardBlockedCategories: guard?.blockedCategories ?? [],
    fallbackToolError: fallbacks?.tool_error ?? '',
    fallbackIdentityBreak: fallbacks?.identity_break ?? '',
    fallbackHandoff: fallbacks?.handoff ?? '',
    handoffMode: handoff?.mode ?? '',
    handoffNotifyAdmin: handoff?.notifyAdmin ?? true
  };
}

function assignText(target: Record<string, unknown>, key: string, raw: string) {
  const value = raw.trim();
  if (value) target[key] = value;
  else delete target[key];
}

function sidecarFromForm(entry: PersonaProfileEntry, form: ProfileForm): PersonaProfileSidecar {
  const base = JSON.parse(JSON.stringify(entry.sidecar ?? {})) as Record<string, any>;
  base.schemaVersion = 1;
  assignText(base, 'mode', form.mode);
  assignText(base, 'disclosure', form.disclosure);
  assignText(base, 'displayName', form.displayName);
  assignText(base, 'relationship', form.relationship);

  const voice = { ...(base.voice ?? {}) };
  assignText(voice, 'register', form.voiceRegister);
  assignText(voice, 'brevity', form.voiceBrevity);
  assignText(voice, 'emojis', form.voiceEmojis);
  assignText(voice, 'signature', form.voiceSignature);
  assignText(voice, 'notes', form.voiceNotes);
  if (Object.keys(voice).length > 0) base.voice = voice;
  else delete base.voice;

  const guard = { ...(base.guard ?? {}) };
  if (form.guardEnabled === 'true') guard.enabled = true;
  else if (form.guardEnabled === 'false') guard.enabled = false;
  else delete guard.enabled;
  assignText(guard, 'strictness', form.guardStrictness);
  assignText(guard, 'classifier', form.guardClassifier);
  assignText(guard, 'fallback', form.guardFallback);
  if (form.guardMaxRegenerations.trim() === '') delete guard.maxRegenerations;
  else guard.maxRegenerations = Number(form.guardMaxRegenerations);
  if ((form.guardBlockedCategories ?? []).length > 0) {
    guard.blockedCategories = Array.from(new Set([
      ...form.guardBlockedCategories.filter(category => (BLOCKED_CATEGORY_OPTIONS as readonly string[]).includes(category)),
      ...HARD_SAFETY_CATEGORIES
    ]));
  } else delete guard.blockedCategories;
  if (Object.keys(guard).length > 0) base.guard = guard;
  else delete base.guard;

  const fallbacks = { ...(base.fallbacks ?? {}) };
  assignText(fallbacks, 'tool_error', form.fallbackToolError);
  assignText(fallbacks, 'identity_break', form.fallbackIdentityBreak);
  assignText(fallbacks, 'handoff', form.fallbackHandoff);
  if (Object.keys(fallbacks).length > 0) base.fallbacks = fallbacks;
  else delete base.fallbacks;

  const handoff = { ...(base.handoff ?? {}) };
  assignText(handoff, 'mode', form.handoffMode);
  if (base.handoff || form.handoffMode || form.handoffNotifyAdmin === false) {
    handoff.notifyAdmin = form.handoffNotifyAdmin;
  } else {
    delete handoff.notifyAdmin;
  }
  if (Object.keys(handoff).length > 0) base.handoff = handoff;
  else delete base.handoff;

  return base as PersonaProfileSidecar;
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="settings-row">
      <div className="settings-row-head">
        <label id={`${id}-label`} htmlFor={id} className="settings-label">{label}</label>
      </div>
      <div className="settings-control">{children}</div>
    </div>
  );
}

export function PersonaProfilesSection({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const profilesQuery = useQuery({
    queryKey: ['persona', 'profiles'],
    queryFn: ({ signal }) => getPersonaProfiles(signal),
    enabled: canManage,
    staleTime: 5_000,
    refetchOnWindowFocus: true
  });
  const entries = profilesQuery.data?.items ?? [];
  const [selectedKey, setSelectedKey] = useState('');
  const selectedEntry = entries.find(entry => entry.key === selectedKey) ?? entries[0];
  const [form, setForm] = useState<ProfileForm>({ ...EMPTY_FORM });
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState(false);

  useEffect(() => {
    if (entries.length === 0) return;
    if (!entries.some(entry => entry.key === selectedKey)) setSelectedKey(entries[0].key);
  }, [entries, selectedKey]);

  useEffect(() => {
    setForm(formFromEntry(selectedEntry));
  }, [selectedEntry?.key, selectedEntry?.sidecarVersion, selectedEntry?.error]);

  function updateField<K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) {
    setForm(current => ({ ...current, [key]: value }));
    setFeedback(null);
  }

  function applyUpdatedEntry(result: PersonaProfileEntry) {
    queryClient.setQueryData<{ items: PersonaProfileEntry[] }>(['persona', 'profiles'], current => current
      ? { items: current.items.map(item => item.key === result.key ? result : item) }
      : { items: [result] });
    setFeedbackError(false);
  }

  const [rollbackTargetVersion, setRollbackTargetVersion] = useState<number | null>(null);
  useEffect(() => {
    const history = selectedEntry?.history ?? [];
    setRollbackTargetVersion(history.length > 0 ? history[history.length - 1].version : null);
  }, [selectedEntry?.key, selectedEntry?.history.length]);

  const saveMutation = useMutation({
    mutationFn: (variables: { entry: PersonaProfileEntry; sidecar: PersonaProfileSidecar }) =>
      putPersonaProfileSidecar(variables.entry.key, {
        expectedVersion: variables.entry.sidecarVersion,
        sidecar: variables.sidecar
      }),
    onSuccess: result => {
      applyUpdatedEntry(result);
      setFeedback(`Sidecar de ${result.key} guardado en la versión ${result.sidecarVersion}. Aplica al siguiente turno.`);
    },
    onError: async (error: unknown) => {
      if (error instanceof PersonaApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['persona', 'profiles'] });
        setFeedback('El sidecar cambió mientras guardabas. Se recargó la última versión.');
      } else {
        setFeedback(error instanceof Error ? error.message : 'No se pudo guardar el sidecar del perfil.');
      }
      setFeedbackError(true);
    }
  });

  const rollbackMutation = useMutation({
    mutationFn: (variables: { entry: PersonaProfileEntry; targetVersion: number | null }) =>
      rollbackPersonaProfileSidecar(variables.entry.key, {
        expectedVersion: variables.entry.sidecarVersion,
        ...(variables.targetVersion !== null ? { targetVersion: variables.targetVersion } : {})
      }),
    onSuccess: result => {
      applyUpdatedEntry(result);
      setFeedback(`Se restauró la versión anterior de ${result.key} como versión ${result.sidecarVersion}.`);
    },
    onError: async (error: unknown) => {
      if (error instanceof PersonaApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['persona', 'profiles'] });
      }
      setFeedback(error instanceof Error ? error.message : 'No se pudo restaurar la versión anterior.');
      setFeedbackError(true);
    }
  });

  const latestHistoryVersion = selectedEntry && selectedEntry.history.length > 0
    ? selectedEntry.history[selectedEntry.history.length - 1].version
    : null;
  const rollbackIsLatest = rollbackTargetVersion === null || rollbackTargetVersion === latestHistoryVersion;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedEntry || saveMutation.isPending) return;
    const sidecar = sidecarFromForm(selectedEntry, form);
    saveMutation.mutate({ entry: selectedEntry, sidecar });
  }

  const pending = saveMutation.isPending || rollbackMutation.isPending;
  const dirty = JSON.stringify(form) !== JSON.stringify(formFromEntry(selectedEntry));

  function toggleBlockedCategory(category: string, checked: boolean) {
    updateField('guardBlockedCategories', checked
      ? Array.from(new Set([...form.guardBlockedCategories, category]))
      : form.guardBlockedCategories.filter(item => item !== category));
  }

  return (
    <section className="system-section" id="persona-profiles" aria-labelledby="persona-profiles-title">
      <div className="system-section-heading">
        <div>
          <p className="eyebrow"><UserRound aria-hidden="true" size={13} /> Perfiles SOUL</p>
          <h2 id="persona-profiles-title">Sidecar por perfil y voz textual</h2>
          <p className="settings-summary">
            Configura modo, divulgación, voz y guardia por perfil en <code>profiles/&lt;key&gt;.persona.json</code>.
            La política global sigue siendo la base y el kill switch maestro; el sidecar se valida completo y conserva historial para rollback.
          </p>
        </div>
        <button className="system-secondary-button" type="button" onClick={() => void profilesQuery.refetch()}
          disabled={profilesQuery.isFetching}>
          <RefreshCw aria-hidden="true" size={14} /> {profilesQuery.isFetching ? 'Actualizando…' : 'Actualizar perfiles'}
        </button>
      </div>

      {profilesQuery.isPending && <p className="system-help">Cargando perfiles…</p>}
      {profilesQuery.isError && <p className="system-inline-error" role="alert">No se pudieron cargar los perfiles y sidecars.</p>}
      {feedback && <p className={`system-feedback${feedbackError ? ' is-error' : ''}`} role={feedbackError ? 'alert' : 'status'}>{feedback}</p>}

      {profilesQuery.isSuccess && selectedEntry && (
        <form onSubmit={submit}>
          <div className="settings-grid">
            <Field id="persona-profile-select" label="Perfil">
              <select id="persona-profile-select" value={selectedEntry.key}
                onChange={event => {
                  if (dirty && !window.confirm('Hay cambios sin guardar en el sidecar. ¿Descartarlos y cambiar de perfil?')) return;
                  setSelectedKey(event.currentTarget.value); setFeedback(null); setFeedbackError(false);
                }} disabled={pending}>
                {entries.map(entry => (
                  <option key={entry.key} value={entry.key}>{entry.key} · {entry.profileName}</option>
                ))}
              </select>
            </Field>
          </div>

          <p className="guard-stat-note">
            Perfil <strong>{selectedEntry.key}</strong> · versión {selectedEntry.sidecarVersion}
            {selectedEntry.updatedAt ? ` · actualizado ${new Date(selectedEntry.updatedAt).toLocaleString('es-CL')}` : ''}
            {selectedEntry.history.length > 0 ? ` · ${selectedEntry.history.length} versión(es) anterior(es)` : ' · sin versiones anteriores'}
          </p>
          {selectedEntry.error === 'SIDECAR_CORRUPT' && (
            <p className="system-inline-error" role="alert">
              El sidecar de este perfil está corrupto y no se aplica: el turno cae a la política global. Guarda un sidecar válido para reemplazarlo o restaura una versión anterior.
            </p>
          )}

          <fieldset className="persona-fieldset">
            <legend>Identidad del perfil</legend>
          <div className="settings-grid">
            <Field id="persona-profile-mode" label="Modo del perfil">
              <select id="persona-profile-mode" value={form.mode} disabled={pending}
                onChange={event => updateField('mode', event.currentTarget.value)}>
                <option value="">Heredar política global</option>
                <option value="assistant">Asistente declarado</option>
                <option value="persona">Personaje ficticio</option>
                <option value="double">Doble digital del dueño</option>
                <option value="hybrid">Híbrido dueño + IA</option>
              </select>
            </Field>
            <Field id="persona-profile-disclosure" label="Divulgación del perfil">
              <select id="persona-profile-disclosure" value={form.disclosure} disabled={pending}
                onChange={event => updateField('disclosure', event.currentTarget.value)}>
                <option value="">Según modo del perfil</option>
                <option value="always">Siempre</option>
                <option value="on_direct_question">Si preguntan directamente</option>
                <option value="never_except_safety">Nunca, salvo seguridad</option>
              </select>
            </Field>
            <Field id="persona-profile-display-name" label="Nombre visible del perfil">
              <input id="persona-profile-display-name" value={form.displayName} disabled={pending}
                onChange={event => updateField('displayName', event.currentTarget.value)} />
            </Field>
            <Field id="persona-profile-relationship" label="Relación declarada">
              <input id="persona-profile-relationship" value={form.relationship} disabled={pending}
                onChange={event => updateField('relationship', event.currentTarget.value)} />
            </Field>
          </div>
          </fieldset>
          <fieldset className="persona-fieldset">
            <legend>Voz textual</legend>
          <div className="settings-grid">
            <Field id="persona-profile-voice-register" label="Registro de voz">
              <select id="persona-profile-voice-register" value={form.voiceRegister} disabled={pending}
                onChange={event => updateField('voiceRegister', event.currentTarget.value)}>
                <option value="">Sin indicación</option>
                <option value="neutral">Neutro</option>
                <option value="warm">Cálido</option>
                <option value="formal">Formal</option>
                <option value="playful">Juguetón</option>
              </select>
            </Field>
            <Field id="persona-profile-voice-brevity" label="Brevedad de voz">
              <select id="persona-profile-voice-brevity" value={form.voiceBrevity} disabled={pending}
                onChange={event => updateField('voiceBrevity', event.currentTarget.value)}>
                <option value="">Sin indicación</option>
                <option value="short">Breve</option>
                <option value="medium">Media</option>
                <option value="long">Larga</option>
              </select>
            </Field>
            <Field id="persona-profile-voice-emojis" label="Emojis en la voz">
              <select id="persona-profile-voice-emojis" value={form.voiceEmojis} disabled={pending}
                onChange={event => updateField('voiceEmojis', event.currentTarget.value)}>
                <option value="">Sin indicación</option>
                <option value="none">Ninguno</option>
                <option value="sparing">Con moderación</option>
                <option value="frequent">Frecuentes</option>
              </select>
            </Field>
            <Field id="persona-profile-voice-notes" label="Notas de voz">
              <input id="persona-profile-voice-notes" value={form.voiceNotes} disabled={pending}
                onChange={event => updateField('voiceNotes', event.currentTarget.value)} />
            </Field>
            <Field id="persona-profile-voice-signature" label="Firma habitual de voz">
              <input id="persona-profile-voice-signature" value={form.voiceSignature} disabled={pending}
                onChange={event => updateField('voiceSignature', event.currentTarget.value)} />
            </Field>
          </div>
          </fieldset>
          <fieldset className="persona-fieldset">
            <legend>Guardia del perfil</legend>
          <div className="settings-grid">
            <Field id="persona-profile-guard-enabled" label="Guardia del perfil">
              <select id="persona-profile-guard-enabled" value={form.guardEnabled} disabled={pending}
                onChange={event => updateField('guardEnabled', event.currentTarget.value)}>
                <option value="">Heredar política global</option>
                <option value="true">Activada en este perfil</option>
                <option value="false">Desactivada en este perfil</option>
              </select>
            </Field>
            <Field id="persona-profile-guard-strictness" label="Estrictez del perfil">
              <select id="persona-profile-guard-strictness" value={form.guardStrictness} disabled={pending}
                onChange={event => updateField('guardStrictness', event.currentTarget.value)}>
                <option value="">Heredar</option>
                <option value="low">Baja</option>
                <option value="medium">Media</option>
                <option value="high">Alta</option>
              </select>
            </Field>
            <Field id="persona-profile-guard-classifier" label="Clasificador del perfil">
              <select id="persona-profile-guard-classifier" value={form.guardClassifier} disabled={pending}
                onChange={event => updateField('guardClassifier', event.currentTarget.value)}>
                <option value="">Heredar</option>
                <option value="off">Desactivado</option>
                <option value="on_suspicion">Solo si hay sospecha</option>
                <option value="always">Siempre</option>
              </select>
            </Field>
            <Field id="persona-profile-guard-regenerations" label="Regeneraciones del perfil">
              <input id="persona-profile-guard-regenerations" type="number" min={0} max={2} step={1}
                value={form.guardMaxRegenerations} disabled={pending}
                onChange={event => updateField('guardMaxRegenerations', event.currentTarget.value)} />
            </Field>
            <Field id="persona-profile-guard-fallback" label="Respaldo del perfil">
              <select id="persona-profile-guard-fallback" value={form.guardFallback} disabled={pending}
                onChange={event => updateField('guardFallback', event.currentTarget.value)}>
                <option value="">Heredar</option>
                <option value="in_character">En personaje</option>
                <option value="handoff">Derivar a humano</option>
                <option value="silence">Silencio con alerta</option>
              </select>
            </Field>
          </div>
          <div className="persona-blocked-categories" role="group" aria-label="Categorías bloqueadas del perfil">
            <span className="settings-label" id="persona-profile-blocked-label">Categorías bloqueadas del perfil</span>
            <span className="settings-hint" id="persona-profile-blocked-hint">Sin selección se evalúan todas. Suplantación de tercero y alto riesgo son obligatorias y no se pueden quitar.</span>
            <div className="guard-tags" aria-labelledby="persona-profile-blocked-label" aria-describedby="persona-profile-blocked-hint">
              {BLOCKED_CATEGORY_OPTIONS.map(category => {
                const hard = HARD_SAFETY_CATEGORIES.has(category);
                const checked = hard || form.guardBlockedCategories.includes(category);
                const id = `persona-profile-blocked-${category}`;
                return (
                  <label className="settings-check persona-check-chip" htmlFor={id} key={category}>
                    <input id={id} type="checkbox" checked={checked} disabled={pending || hard}
                      onChange={event => toggleBlockedCategory(category, event.currentTarget.checked)} />
                    {guardCategoryLabel(category)}{hard ? ' (obligatoria)' : ''}
                  </label>
                );
              })}
            </div>
          </div>
          </fieldset>
          <fieldset className="persona-fieldset">
            <legend>Respaldos y derivación</legend>
          <div className="settings-grid">
            <Field id="persona-profile-fallback-tool" label="Respaldo de error de herramienta">
              <input id="persona-profile-fallback-tool" value={form.fallbackToolError} disabled={pending}
                onChange={event => updateField('fallbackToolError', event.currentTarget.value)} />
            </Field>
            <Field id="persona-profile-fallback-identity" label="Respaldo de ruptura de identidad">
              <input id="persona-profile-fallback-identity" value={form.fallbackIdentityBreak} disabled={pending}
                onChange={event => updateField('fallbackIdentityBreak', event.currentTarget.value)} />
            </Field>
            <Field id="persona-profile-fallback-handoff" label="Respaldo de handoff">
              <input id="persona-profile-fallback-handoff" value={form.fallbackHandoff} disabled={pending}
                onChange={event => updateField('fallbackHandoff', event.currentTarget.value)} />
            </Field>
            <Field id="persona-profile-handoff-mode" label="Modo de handoff del perfil">
              <select id="persona-profile-handoff-mode" value={form.handoffMode} disabled={pending}
                onChange={event => updateField('handoffMode', event.currentTarget.value)}>
                <option value="">Heredar</option>
                <option value="owner">Dueño</option>
                <option value="human">Humano</option>
                <option value="silence">Silencio</option>
              </select>
            </Field>
            <Field id="persona-profile-handoff-notify" label="Avisar al admin en handoff">
              <input id="persona-profile-handoff-notify" type="checkbox"
                checked={form.handoffNotifyAdmin} disabled={pending}
                onChange={event => updateField('handoffNotifyAdmin', event.currentTarget.checked)} />
            </Field>
          </div>
          </fieldset>

          <div className="persona-rollback-tools">
            <label htmlFor="persona-profile-rollback-version">Versión a restaurar</label>
            <select id="persona-profile-rollback-version" value={rollbackTargetVersion ?? ''}
              disabled={pending || selectedEntry.history.length === 0}
              onChange={event => setRollbackTargetVersion(event.currentTarget.value === '' ? null : Number(event.currentTarget.value))}>
              {selectedEntry.history.length === 0 && <option value="">Sin versiones anteriores</option>}
              {[...selectedEntry.history].reverse().map(entry => (
                <option key={entry.version} value={entry.version}>
                  Versión {entry.version} · {new Date(entry.createdAt).toLocaleString('es-CL')} · {entry.updatedBy}
                </option>
              ))}
            </select>
          </div>

          <div className="settings-save-actions">
            <span className="settings-save-count" role="status">
              {dirty ? 'Cambios sin guardar en el sidecar' : 'Sin cambios en el sidecar'}
            </span>
            <button className="system-secondary-button" type="button"
              onClick={() => selectedEntry && rollbackMutation.mutate({ entry: selectedEntry, targetVersion: rollbackTargetVersion })}
              disabled={pending || selectedEntry.history.length === 0}
              title={selectedEntry.history.length === 0
                ? 'No hay una versión anterior guardada.'
                : rollbackIsLatest
                  ? 'Restaura la versión anterior válida como una versión nueva.'
                  : 'Restaura la versión elegida como una versión nueva; el historial se conserva.'}>
              <RotateCcw aria-hidden="true" size={14} /> {rollbackMutation.isPending
                ? 'Restaurando…'
                : rollbackIsLatest ? 'Restaurar versión anterior' : 'Restaurar versión elegida'}
            </button>
            <button className="system-primary-button" type="submit" disabled={pending || !dirty}>
              <Save aria-hidden="true" size={14} /> {saveMutation.isPending ? 'Guardando…' : 'Guardar sidecar del perfil'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
