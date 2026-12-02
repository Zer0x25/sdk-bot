import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type MouseEvent,
  type ReactNode,
  type SetStateAction
} from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Bot,
  ChartNoAxesColumnIncreasing,
  Inbox,
  MessageCircleMore,
  RadioTower,
  Settings2,
  SlidersHorizontal,
  UsersRound
} from 'lucide-react';
import { ThemeToggle } from '../shared/ThemeToggle';

const AssistantDraftGuardContext = createContext<Dispatch<SetStateAction<boolean>>>(() => {});

export function useAssistantDraftGuard() {
  return useContext(AssistantDraftGuardContext);
}

const navigation = [
  { to: '/', label: 'Bandeja', icon: Inbox, end: true },
  { to: '/summary', label: 'Resumen', icon: ChartNoAxesColumnIncreasing },
  { to: '/contacts', label: 'Contactos', icon: UsersRound },
  { to: '/channels', label: 'Canales', icon: RadioTower },
  { to: '/assistant', label: 'Asistente', icon: Bot },
  { to: '/settings', label: 'Ajustes', icon: SlidersHorizontal }
];

function conversationIdFromPath(pathname: string) {
  const segment = /^\/([^/]+)$/.exec(pathname)?.[1];
  if (!segment) return null;
  try {
    const id = decodeURIComponent(segment);
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function AppShell({ children, recovery = false }: { children: ReactNode; recovery?: boolean }) {
  const [assistantDraftDirty, setAssistantDraftDirty] = useState(false);
  const location = useLocation();
  const previousPathname = useRef(location.pathname);
  const returnFocusConversationId = useRef<string | null>(null);

  useLayoutEffect(() => {
    const previousConversationId = conversationIdFromPath(previousPathname.current);
    const currentConversationId = conversationIdFromPath(location.pathname);
    previousPathname.current = location.pathname;
    const isMobile = typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 760px)').matches;

    if (currentConversationId) {
      returnFocusConversationId.current = currentConversationId;
      if (isMobile) document.querySelector<HTMLAnchorElement>('.mobile-back-button')?.focus({ preventScroll: true });
      return;
    }

    if (location.pathname !== '/' || !previousConversationId) return;
    const conversationId = returnFocusConversationId.current ?? previousConversationId;
    returnFocusConversationId.current = null;
    if (!isMobile) return;

    const expectedPathSuffix = `/${encodeURIComponent(conversationId)}`;
    const conversationLink = Array.from(document.querySelectorAll<HTMLAnchorElement>('.conversation-card'))
      .find(link => new URL(link.href).pathname.endsWith(expectedPathSuffix));
    const listFallback = document.querySelector<HTMLElement>('.conversation-list')
      ?? document.querySelector<HTMLInputElement>('.conversation-column input[type="search"]');
    (conversationLink ?? listFallback)?.focus({ preventScroll: true });
  }, [location.pathname]);

  function guardNavigation(event: MouseEvent<HTMLAnchorElement>) {
    if (!assistantDraftDirty || new URL(event.currentTarget.href).pathname === window.location.pathname) return;
    if (!window.confirm('Hay cambios sin guardar en Asistente. ¿Descartar el borrador y salir?')) {
      event.preventDefault();
      return;
    }
    setAssistantDraftDirty(false);
  }

  return (
    <AssistantDraftGuardContext.Provider value={setAssistantDraftDirty}>
    <div className="app-frame">
      <a className="skip-link" href="#main-content">Saltar al contenido</a>
      <aside className="workspace-rail" aria-label="SDK-Bot">
        <NavLink className="brand-mark" to={recovery ? '/system' : '/'} aria-label={recovery ? 'SDK-Bot, ir a Sistema' : 'SDK-Bot, ir a la bandeja'} end onClick={guardNavigation}>
          <MessageCircleMore aria-hidden="true" size={23} strokeWidth={2.2} />
        </NavLink>
        <nav className="rail-navigation" aria-label="Navegación principal">
          {!recovery && navigation.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              className={({ isActive }) => `rail-link${isActive ? ' is-active' : ''}`}
              to={to}
              end={end}
              aria-label={label}
              title={label}
              onClick={guardNavigation}
            >
              <Icon aria-hidden="true" size={21} strokeWidth={1.9} />
              <span className="rail-link-label">{label}</span>
            </NavLink>
          ))}
          <NavLink
            className={({ isActive }) => `rail-link mobile-system-link${isActive ? ' is-active' : ''}`}
            to="/system"
            aria-label="Sistema"
            title="Sistema"
            onClick={guardNavigation}
          >
            <Settings2 aria-hidden="true" size={21} strokeWidth={1.9} />
            <span className="rail-link-label">Sistema</span>
          </NavLink>
          <ThemeToggle />
        </nav>
        <div className="rail-footer">
          <NavLink
            className={({ isActive }) => `rail-link${isActive ? ' is-active' : ''}`}
            to="/system"
            aria-label="Sistema"
            title="Sistema"
            onClick={guardNavigation}
          >
            <Settings2 aria-hidden="true" size={21} strokeWidth={1.9} />
            <span className="rail-link-label">Sistema</span>
          </NavLink>
        </div>
      </aside>
      <main id="main-content" className="app-content" tabIndex={-1}>
        {children}
      </main>
    </div>
    </AssistantDraftGuardContext.Provider>
  );
}

export function BrandLabel() {
  return (
    <div className="brand-label">
      <div className="brand-label-icon"><Bot aria-hidden="true" size={17} /></div>
      <span>SDK-Bot</span>
    </div>
  );
}
