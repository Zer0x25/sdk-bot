import { UserRound, X } from 'lucide-react';
import type { RefObject } from 'react';
import type { Conversation } from './api';
import { contactDisplayLabel } from './contactDisplayLabel';

// Contact details drawer. Presentational: open state lives in the thread.
// `drawerRef` lets the parent keep its focus trap.
export function ContactDetailsDrawer({ conversation, drawerRef, onClose }: {
  conversation?: Conversation;
  drawerRef: RefObject<HTMLElement | null>;
  onClose(): void;
}) {
  return (
    <div className="details-drawer-backdrop" role="presentation" onClick={onClose}>
      <aside ref={drawerRef} id="contact-details-drawer" className="details-drawer" role="dialog" aria-modal="true" aria-label="Detalles del contacto" tabIndex={-1} onClick={e => e.stopPropagation()}>
        <header className="details-drawer-header">
          <h2>Detalles del contacto</h2>
          <button className="icon-button" type="button" aria-label="Cerrar detalles" onClick={onClose}><X aria-hidden="true" size={19} /></button>
        </header>
        <div className="details-drawer-body">
          <div className="contact-profile">
            <div className="contact-profile-avatar" aria-hidden="true"><UserRound size={24} /></div>
            <h3>{conversation ? contactDisplayLabel(conversation) : 'Contacto sin nombre'}</h3>
          </div>
          <dl className="detail-list">
            <div><dt>Teléfono</dt><dd>{conversation?.contactPhone ? `+${conversation.contactPhone}` : 'No disponible'}</dd></div>
            <div><dt>Estado</dt><dd>{conversation?.control.lifecycle === 'open' ? 'Abierta' : 'Resuelta'}</dd></div>
            <div><dt>Permiso</dt><dd>{conversation?.control.accessPolicy === 'allowed' ? 'Permitido' : conversation?.control.accessPolicy === 'ignored' ? 'Ignorado' : 'Neutro'}</dd></div>
            <div><dt>Atención</dt><dd>{conversation?.control.automationMode === 'human' ? 'Humana' : conversation?.control.automationMode === 'off' ? 'Pausada' : 'IA'}</dd></div>
            <div><dt>Mensajes sin leer</dt><dd>{conversation?.unreadCount ?? 0}</dd></div>
          </dl>
        </div>
      </aside>
    </div>
  );
}