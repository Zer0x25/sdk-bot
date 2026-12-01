// @ts-check
/**
 * 🚀 Punto de entrada del frontend (ES Modules nativos)
 */

import { $, $$ } from './utils.js';
import { getStatus } from './api.js';
import { initDashboardTab, renderDashboard, renderDashboardError } from './tabs/dashboard.js';
import { initWhatsAppTab, onWhatsAppTabOpen, refreshSession, refreshPairingState, stopWhatsAppTab } from './tabs/whatsapp.js';
import { initContactsTab, resetContactList } from './tabs/contacts.js';
import { initProfilesTab, loadProfiles } from './tabs/profiles.js';
import { initLogsTab, onLogsTabOpen, stopLogs } from './tabs/logs.js';
import { initTelegramTab, loadTgSettings } from './tabs/telegram.js';

const livedot = $('#livedot');
const livetext = $('#livetext');

let currentPage = 'dashboard';
let recovering = false;
let dashboardInterval;
let pairingInterval;

const pages = {
  dashboard: 'page-dashboard',
  pairing: 'page-pairing',
  contactos: 'page-contactos',
  perfiles: 'page-perfiles',
  logs: 'page-logs',
  integrations: 'page-integrations'
};

export function showPage(name) {
  if (recovering) return;
  if (!pages[name]) name = 'dashboard';
  currentPage = name;

  for (const p of Object.keys(pages)) {
    const el = document.getElementById(pages[p]);
    if (el) el.hidden = p !== name;
    const tabEl = $('.nav .tab[data-page="' + p + '"]');
    if (tabEl) tabEl.classList.toggle('on', p === name);
  }

  if (name === 'pairing') onWhatsAppTabOpen();
  if (name === 'contactos') resetContactList();
  if (name === 'perfiles') loadProfiles();
  if (name === 'logs') onLogsTabOpen();
  if (name === 'integrations') loadTgSettings();

  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
}

function showRecovery(diagnostic) {
  recovering = true;
  clearInterval(dashboardInterval);
  clearInterval(pairingInterval);
  stopLogs();
  stopWhatsAppTab();
  $('.nav').setAttribute('hidden', '');
  for (const page of Object.values(pages)) document.getElementById(page).hidden = true;
  $('#page-recovery').removeAttribute('hidden');
  $('#recovery-phase').textContent = diagnostic.phase ?? 'Sin fase disponible';
  $('#recovery-id').textContent = diagnostic.resetId ?? 'Sin ID disponible';
  $('#recovery-purged').textContent = diagnostic.purged === true ? 'Confirmada' : diagnostic.purged === false ? 'Sin iniciar' : 'Sin confirmar';
  $('#recovery-code').textContent = diagnostic.code;
  livedot.className = 'dot dead';
  livetext.textContent = 'en recuperación';
}

async function refresh() {
  try {
    const d = await getStatus();
    if (recovering) return;
    if (d.status === 'recovery' && d.ready === false) {
      showRecovery(d);
      return;
    }
    renderDashboard(d);
    livedot.className = 'dot';
    livetext.textContent = 'en vivo · ' + new Date().toLocaleTimeString();
  } catch (e) {
    if (recovering) return;
    renderDashboardError(e);
    livedot.className = 'dot dead';
    livetext.textContent = 'desconectado del gateway';
  }
}

async function refreshRecovery() {
  const button = $('#recovery-refresh');
  const notice = $('#recovery-error');
  if (button.getAttribute('aria-disabled') === 'true') return;
  button.setAttribute('aria-disabled', 'true');
  button.textContent = 'Actualizando…';
  notice.setAttribute('hidden', '');
  try {
    const diagnostic = await getStatus();
    if (diagnostic.status === 'recovery' && diagnostic.ready === false) showRecovery(diagnostic);
    else if (diagnostic.status === 'ok') location.reload();
    else notice.removeAttribute('hidden');
  } catch {
    notice.removeAttribute('hidden');
  } finally {
    button.removeAttribute('aria-disabled');
    button.textContent = 'Actualizar diagnóstico';
  }
}

// Inicialización general
async function init() {
  $('#recovery-refresh').addEventListener('click', refreshRecovery);
  await refresh();
  if (recovering) return;
  $('.nav').removeAttribute('hidden');
  // Inicializar pestañas
  initDashboardTab(refresh);
  initWhatsAppTab();
  initContactsTab();
  initProfilesTab();
  initLogsTab();
  initTelegramTab();

  // Navegación
  $$('.nav .tab').forEach(t => {
    t.addEventListener('click', () => {
      const target = /** @type {HTMLElement} */ (t);
      if (target.dataset.page) showPage(target.dataset.page);
    });
  });

  window.addEventListener('hashchange', () => {
    showPage(location.hash.replace('#', ''));
  });

  // Polling de dashboard (cada 10s) — pausa cuando la pestaña está oculta.
  dashboardInterval = setInterval(refresh, 10000);
  document.addEventListener('visibilitychange', () => {
    if (recovering) return;
    if (document.hidden) {
      clearInterval(dashboardInterval);
      dashboardInterval = null;
    } else if (!dashboardInterval) {
      refresh();
      dashboardInterval = setInterval(refresh, 10000);
    }
  });

  // Polling auxiliar de pairing (cada 15s) — pausa cuando la pestaña está oculta.
  pairingInterval = setInterval(() => {
    if (!document.hidden && currentPage === 'pairing') {
      refreshSession();
      refreshPairingState();
    }
  }, 15000);
  document.addEventListener('visibilitychange', () => {
    if (recovering) return;
    if (document.hidden) {
      clearInterval(pairingInterval);
    } else {
      pairingInterval = setInterval(() => {
        if (currentPage === 'pairing') {
          refreshSession();
          refreshPairingState();
        }
      }, 15000);
    }
  });

  // Abrir la pestaña inicial según el hash
  showPage((location.hash || '').replace('#', ''));
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
