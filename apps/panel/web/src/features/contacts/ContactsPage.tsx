import { usePanelSession } from '../../app/usePanelSession';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { MessageCircleMore, RefreshCw, Search, UsersRound } from 'lucide-react';
import {
  getAutomationProfiles,
  getAccounts,
  getContactDirectory,
  getConversations,
  PanelApiError,
  updateContactDirectory,
  updateConversationSettings,
  type AutomationProfilesResponse,
  type Channel,
  type ContactDirectoryResponse,
  type Conversation,
  type ConversationControl,
  type PageCursor,
  type UpdateContactDirectoryRequest,
  type UpdateConversationRequest
} from '../inbox/api';
import { useInfiniteScroll } from '../../shared/useInfiniteScroll';
import { contactDisplayLabel } from '../inbox/contactDisplayLabel';

type ContactUpdate =
  | { conversation: Conversation; kind: 'access'; value: ConversationControl['accessPolicy'] }
  | { conversation: Conversation; kind: 'profile'; value: string | null };

type AgendaContact = ContactDirectoryResponse['items'][number];
type AgendaUpdate =
  | { item: AgendaContact; kind: 'access'; value: ConversationControl['accessPolicy'] }
  | { item: AgendaContact; kind: 'profile'; value: string | null };

function AccessPolicySelect({ label, value, disabled, onChange }: {
  label: string;
  value: ConversationControl['accessPolicy'];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <select aria-label={`Permiso de ${label}`} value={value} disabled={disabled}
      onChange={event => onChange(event.currentTarget.value)}>
      <option value="neutral">Neutro</option><option value="allowed">Permitido</option><option value="ignored">Ignorado</option>
    </select>
  );
}

function ProfileSelect({ label, profileKey, profiles, profileExists, disabled, onChange }: {
  label: string;
  profileKey: string | null;
  profiles: AutomationProfilesResponse['items'];
  profileExists: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <select aria-label={`Perfil IA de ${label}`} value={profileKey || ''} disabled={disabled}
      onChange={event => onChange(event.currentTarget.value)}>
      <option value="">Heredar del sistema</option>
      {profileKey && !profileExists && <option value={profileKey}>{profileKey} (no disponible)</option>}
      {profiles.map(profile => <option key={profile.key} value={profile.key}>{profile.name}</option>)}
    </select>
  );
}

const channelLabels: Record<Channel, string> = { whatsapp: 'WhatsApp', telegram: 'Telegram' };
const accessLabels: Record<ConversationControl['accessPolicy'], string> = {
  allowed: 'Permitido', ignored: 'Ignorado', neutral: 'Neutro'
};

function asError(value: unknown) {
  return value instanceof Error ? value : new Error('No se pudo cargar el contenido.');
}

export function ContactsPage() {
  const queryClient = useQueryClient();
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState<Channel | ''>('');
  const [activeTab, setActiveTab] = useState<'conversations' | 'agenda'>('conversations');
  const [updateError, setUpdateError] = useState<string | null>(null);
  const tableWrapRef = useRef<HTMLDivElement | null>(null);
  const conversationsTabRef = useRef<HTMLButtonElement | null>(null);
  const agendaTabRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchText.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  const sessionQuery = usePanelSession();
  const profilesQuery = useQuery({
    queryKey: ['contacts', 'profiles'],
    queryFn: ({ signal }) => getAutomationProfiles(signal),
    staleTime: 30_000
  });
  const accountsQuery = useQuery({
    queryKey: ['contacts', 'accounts'],
    queryFn: ({ signal }) => getAccounts(signal),
    staleTime: 30_000
  });
  const conversationsQuery = useInfiniteQuery({
    queryKey: ['contacts', 'conversations', search, channel],
    initialPageParam: undefined as PageCursor | undefined,
    queryFn: ({ pageParam, signal }) => getConversations({
      search: search || undefined,
      channel: channel || undefined,
      cursor: pageParam
    }, signal),
    getNextPageParam: page => page.nextCursor ?? undefined,
    staleTime: 5_000
  });
  const nextPageError = conversationsQuery.isFetchNextPageError
    ? asError(conversationsQuery.error)
    : null;
  const expiredContactsCursor = nextPageError instanceof PanelApiError
    && (nextPageError.code === 'CURSOR_EXPIRED' || nextPageError.code === 'DATA_EPOCH_MISMATCH');
  const loadMoreRef = useInfiniteScroll(tableWrapRef, {
    enabled: Boolean(conversationsQuery.hasNextPage && !nextPageError),
    loading: conversationsQuery.isFetchingNextPage,
    onLoadMore: () => conversationsQuery.fetchNextPage()
  });

  useEffect(() => {
    tableWrapRef.current?.scrollTo?.({ top: 0 });
  }, [search, channel]);

  const agendaQuery = useInfiniteQuery({
    queryKey: ['contacts', 'directory', search],
    initialPageParam: undefined as PageCursor | undefined,
    queryFn: ({ pageParam, signal }) => getContactDirectory({
      search: search || undefined,
      soloSinConversacion: true,
      cursor: pageParam
    }, signal),
    getNextPageParam: page => page.nextCursor ?? undefined,
    staleTime: 5_000
  });
  const agendaItems = agendaQuery.data?.pages.flatMap(page => page.items) ?? [];
  const showAgendaTab = channel !== 'telegram'
    && (agendaQuery.isPending || agendaQuery.isError || agendaItems.length > 0 || Boolean(search));

  useEffect(() => {
    if (!showAgendaTab && activeTab === 'agenda') setActiveTab('conversations');
  }, [activeTab, showAgendaTab]);

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!showAgendaTab) return;
    const order: Array<'conversations' | 'agenda'> = ['conversations', 'agenda'];
    const currentIndex = order.indexOf(activeTab);
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % order.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + order.length) % order.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = order.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = order[nextIndex];
    setActiveTab(nextTab);
    (nextTab === 'conversations' ? conversationsTabRef : agendaTabRef).current?.focus();
  }

  function retryAgendaNextPage() {
    const error = asError(agendaQuery.error);
    if (error instanceof PanelApiError
      && (error.code === 'CURSOR_EXPIRED' || error.code === 'DATA_EPOCH_MISMATCH')) {
      void queryClient.resetQueries({ queryKey: ['contacts', 'directory', search] });
      return;
    }
    void agendaQuery.fetchNextPage();
  }

  const updateMutation = useMutation({
    mutationFn: ({ conversation, kind, value }: ContactUpdate) => {
      const request: UpdateConversationRequest = {
        expectedVersion: conversation.control.controlVersion,
        ...(kind === 'access' ? { accessPolicy: value as ConversationControl['accessPolicy'] }
          : { profileKey: value as string | null })
      };
      return updateConversationSettings(conversation.id, request);
    },
    onSuccess: () => {
      setUpdateError(null);
      void queryClient.invalidateQueries({ queryKey: ['contacts', 'conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['inbox'] });
    },
    onError: error => {
      setUpdateError(asError(error).message);
      void queryClient.invalidateQueries({ queryKey: ['contacts', 'conversations'] });
    }
  });

  const agendaMutation = useMutation({
    mutationFn: ({ item, kind, value }: AgendaUpdate) => {
      const request: UpdateContactDirectoryRequest = kind === 'access'
        ? { accessPolicy: value as ConversationControl['accessPolicy'] }
        : { profileKey: value as string | null };
      const whatsappAccounts = (accountsQuery.data?.items ?? []).filter(account => account.channel === 'whatsapp');
      return updateContactDirectory(item.id, whatsappAccounts.length === 1
        ? { ...request, accountId: whatsappAccounts[0].id }
        : request);
    },
    onSuccess: () => {
      setUpdateError(null);
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
      void queryClient.invalidateQueries({ queryKey: ['inbox'] });
    },
    onError: error => {
      setUpdateError(asError(error).message);
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
    }
  });

  const conversations = conversationsQuery.data?.pages.flatMap(page => page.items) ?? [];
  const canManage = sessionQuery.data?.actor.capabilities.includes('conversations:write') === true;
  const busyFor = (conversationId: string) => updateMutation.isPending
    && updateMutation.variables?.conversation.id === conversationId;

  function saveAccess(conversation: Conversation, value: string) {
    if (!['allowed', 'ignored', 'neutral'].includes(value)) return;
    updateMutation.mutate({ conversation, kind: 'access', value: value as ConversationControl['accessPolicy'] });
  }

  function saveProfile(conversation: Conversation, value: string) {
    updateMutation.mutate({ conversation, kind: 'profile', value: value || null });
  }

  const agendaBusyFor = (itemId: string) => agendaMutation.isPending
    && agendaMutation.variables?.item.id === itemId;

  function saveAgendaAccess(item: AgendaContact, value: string) {
    if (!['allowed', 'ignored', 'neutral'].includes(value)) return;
    agendaMutation.mutate({ item, kind: 'access', value: value as ConversationControl['accessPolicy'] });
  }

  function saveAgendaProfile(item: AgendaContact, value: string) {
    agendaMutation.mutate({ item, kind: 'profile', value: value || null });
  }

  function retryNextPage() {
    if (nextPageError instanceof PanelApiError
      && (nextPageError.code === 'CURSOR_EXPIRED' || nextPageError.code === 'DATA_EPOCH_MISMATCH')) {
      void queryClient.resetQueries({ queryKey: ['contacts', 'conversations', search, channel] });
      return;
    }
    void conversationsQuery.fetchNextPage();
  }

  return (
    <section className="contacts-page" aria-labelledby="contacts-title">
      <header className="contacts-header">
        <div>
          <p className="eyebrow"><UsersRound aria-hidden="true" size={14} /> Directorio de conversaciones</p>
          <h1 id="contacts-title">Contactos</h1>
          <p className="contacts-subtitle">Gestiona el permiso y el perfil IA desde el mismo control que usa la bandeja.</p>
        </div>
      </header>

      <p className="contacts-privacy-note">
        Contactos con conversación archivada y agenda sin conversación. La búsqueda admite nombre, teléfono o LID visibles; las identidades técnicas del canal no se muestran.
      </p>

      <div className="contacts-tabs" role="tablist" aria-label="Tipo de contactos">
        <button ref={conversationsTabRef} id="contacts-conversations-tab" type="button" role="tab"
          aria-selected={activeTab === 'conversations'} aria-controls="contacts-conversations-panel"
          tabIndex={activeTab === 'conversations' ? 0 : -1} onClick={() => setActiveTab('conversations')}
          onKeyDown={onTabKeyDown}>
          Conversaciones
        </button>
        {showAgendaTab && (
          <button ref={agendaTabRef} id="contacts-agenda-tab" type="button" role="tab"
            aria-selected={activeTab === 'agenda'} aria-controls="contacts-agenda-panel"
            tabIndex={activeTab === 'agenda' ? 0 : -1} onClick={() => setActiveTab('agenda')}
            onKeyDown={onTabKeyDown}>
            Agenda sin conversación{agendaItems.length > 0 ? ` (${agendaItems.length})` : ''}
          </button>
        )}
      </div>

      <div className="contacts-toolbar">
        <label className="contacts-search">
          <Search aria-hidden="true" size={16} />
          <span className="visually-hidden">Buscar contactos</span>
          <input type="search" value={searchText} onChange={event => setSearchText(event.currentTarget.value)}
            placeholder="Buscar por nombre, teléfono o LID" />
        </label>
        <label className="contacts-channel-filter">
          <span>Canal</span>
          <select aria-label="Filtrar contactos por canal" value={channel}
            onChange={event => setChannel(event.currentTarget.value as Channel | '')}>
            <option value="">Todos</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="telegram">Telegram</option>
          </select>
        </label>
        {sessionQuery.isPending ? <span className="contacts-permission-state">Comprobando permisos…</span>
          : sessionQuery.isError ? <span className="contacts-permission-state" role="alert">No se pudo comprobar el permiso de edición.</span>
            : !canManage && <span className="contacts-permission-state">Vista de solo lectura</span>}
      </div>

      {updateError && <div className="contacts-error" role="alert">{updateError}</div>}
      {profilesQuery.isError && (
        <div className="contacts-error" role="alert">No se pudo cargar el inventario de perfiles. Puedes conservar el perfil heredado.</div>
      )}
      {conversationsQuery.isError && conversationsQuery.data && !conversationsQuery.isFetchNextPageError && (
        <div className="contacts-error" role="alert">
          No se pudo actualizar la lista. {asError(conversationsQuery.error).message}
          <button className="text-button" type="button" onClick={() => void conversationsQuery.refetch()}>Reintentar</button>
        </div>
      )}
      <div className="contacts-results" role="tabpanel" id="contacts-conversations-panel"
        aria-labelledby="contacts-conversations-tab" hidden={activeTab !== 'conversations'}>
        {conversationsQuery.isPending && <div className="contacts-state" role="status">Cargando contactos…</div>}
        {conversationsQuery.isError && !conversationsQuery.data && (
          <div className="contacts-state contacts-state-error" role="alert">
            <div><h2>No se pudieron cargar los contactos</h2><p>{asError(conversationsQuery.error).message}</p></div>
            <button type="button" onClick={() => void conversationsQuery.refetch()}><RefreshCw aria-hidden="true" size={15} /> Reintentar</button>
          </div>
        )}

        {conversationsQuery.data && conversations.length === 0 && (
          <div className="contacts-state"><h2>No hay contactos para mostrar</h2>
            <p>{search || channel ? 'Prueba con otra búsqueda o canal.' : 'Las conversaciones nuevas aparecerán aquí cuando queden archivadas.'}</p>
          </div>
        )}

        {conversations.length > 0 && (
          <div className="contacts-table-wrap" ref={tableWrapRef} role="region" aria-label="Lista de contactos"
            aria-busy={conversationsQuery.isFetchingNextPage} tabIndex={0}>
            <table className="contacts-table">
              <thead><tr>
                <th scope="col">Contacto</th><th scope="col">Canal</th>
                <th scope="col">Permiso</th><th scope="col">Perfil IA</th><th scope="col">Conversación</th>
              </tr></thead>
              <tbody>{conversations.map(conversation => {
                const label = contactDisplayLabel(conversation);
                const busy = busyFor(conversation.id);
                const profileKey = conversation.control.profileKey;
                const profiles = profilesQuery.data?.items ?? [];
                const profileExists = profileKey === null || profiles.some(profile => profile.key === profileKey) || profileKey === (sessionQuery.data?.policy.globalProfileKey ?? 'default');
                const account = accountsQuery.data?.items.find(item => item.id === conversation.accountId);
                return (
                  <tr key={conversation.id}>
                    <th scope="row">
                      <span className="contacts-name">{label}</span>
                      {conversation.requiresReview && <span className="contacts-review">Requiere revisión</span>}
                    </th>
                    <td data-label="Canal">{account ? channelLabels[account.channel] : 'No disponible'}</td>
                    <td data-label="Permiso">{canManage ? (
                      <AccessPolicySelect label={label} value={conversation.control.accessPolicy} disabled={busy}
                        onChange={value => saveAccess(conversation, value)} />
                    ) : accessLabels[conversation.control.accessPolicy]}</td>
                    <td data-label="Perfil IA">{canManage ? (
                      <ProfileSelect label={label} profileKey={profileKey} profiles={profiles} profileExists={profileExists}
                        disabled={busy || profilesQuery.isPending || profilesQuery.isError}
                        onChange={value => saveProfile(conversation, value)} />
                    ) : profileKey || 'Heredado del sistema'}</td>
                    <td data-label="Conversación"><Link className="contacts-open-link" to={`/${conversation.id}`}>
                      <MessageCircleMore aria-hidden="true" size={15} /> Abrir chat
                    </Link></td>
                  </tr>
                );
              })}
                {conversationsQuery.hasNextPage && <tr className="contacts-pagination-row"><td colSpan={5}>
                  <div className="contacts-load-more-sentinel" ref={loadMoreRef}>
                    {conversationsQuery.isFetchingNextPage ? <span role="status">Cargando contactos…</span>
                      : nextPageError ? <div className="contacts-pagination-error" role="alert">
                        <span>{nextPageError.message}</span>
                        <button className="contacts-load-more" type="button" onClick={retryNextPage}>
                          {expiredContactsCursor ? 'Actualizar lista' : 'Reintentar'}
                        </button>
                      </div>
                        : <button className="contacts-load-more" type="button" onClick={() => void conversationsQuery.fetchNextPage()}>
                          Cargar más contactos
                        </button>}
                  </div>
                </td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showAgendaTab && (
        <section className="agenda-section" role="tabpanel" id="contacts-agenda-panel"
          aria-labelledby="contacts-agenda-tab" hidden={activeTab !== 'agenda'}>
          <h2 id="agenda-title">Agenda sin conversación</h2>
          <p className="contacts-subtitle">Contactos de la agenda que todavía no tienen una conversación archivada. Al cambiar su permiso o perfil se crea su conversación archivada con ese estado.</p>

          {agendaQuery.isPending && <div className="contacts-state" role="status">Cargando agenda…</div>}
          {agendaQuery.isError && !agendaQuery.data && (
            <div className="contacts-state contacts-state-error" role="alert">
              <div><h2>No se pudo cargar la agenda</h2><p>{asError(agendaQuery.error).message}</p></div>
              <button type="button" onClick={() => void agendaQuery.refetch()}><RefreshCw aria-hidden="true" size={15} /> Reintentar</button>
            </div>
          )}
          {agendaQuery.data && agendaItems.length === 0 && (
            <p className="contacts-subtitle">{search ? 'Sin resultados en la agenda para esta búsqueda.' : 'No hay contactos de agenda sin conversación.'}</p>
          )}

          {agendaItems.length > 0 && (
            <div className="contacts-table-wrap" role="region" aria-label="Lista de contactos de agenda">
              <table className="contacts-table">
                <thead><tr>
                  <th scope="col">Contacto</th><th scope="col">Teléfono</th>
                  <th scope="col">Permiso</th><th scope="col">Perfil IA</th>
                </tr></thead>
                <tbody>{agendaItems.map(item => {
                  const label = contactDisplayLabel(item);
                  const busy = agendaBusyFor(item.id);
                  const editable = canManage && !item.requiresReview;
                  const profiles = profilesQuery.data?.items ?? [];
                  const profileExists = item.profileKey === null || profiles.some(profile => profile.key === item.profileKey)
                    || item.profileKey === (sessionQuery.data?.policy.globalProfileKey ?? 'default');
                  return (
                    <tr key={item.id}>
                      <th scope="row">
                        <span className="contacts-name">{label}</span>
                        {item.requiresReview && <span className="contacts-review">Requiere revisión</span>}
                      </th>
                      <td data-label="Teléfono">{item.contactPhone || '—'}</td>
                      <td data-label="Permiso">{editable ? (
                        <AccessPolicySelect label={label} value={item.accessPolicy} disabled={busy}
                          onChange={value => saveAgendaAccess(item, value)} />
                      ) : accessLabels[item.accessPolicy]}</td>
                      <td data-label="Perfil IA">{editable ? (
                        <ProfileSelect label={label} profileKey={item.profileKey} profiles={profiles} profileExists={profileExists}
                          disabled={busy || profilesQuery.isPending || profilesQuery.isError}
                          onChange={value => saveAgendaProfile(item, value)} />
                      ) : item.profileKey || 'Por defecto'}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          )}

          {agendaQuery.hasNextPage && (
            <div className="agenda-load-more">
              {agendaQuery.isFetchingNextPage ? <span role="status">Cargando agenda…</span>
                : agendaQuery.isFetchNextPageError ? (
                  <span role="alert">No se pudo cargar más agenda.{' '}
                    <button className="text-button" type="button" onClick={retryAgendaNextPage}>Reintentar</button></span>
                ) : (
                  <button className="contacts-load-more" type="button" onClick={() => void agendaQuery.fetchNextPage()}>
                    Cargar más agenda
                  </button>
                )}
            </div>
          )}
        </section>
      )}
    </section>
  );
}
