import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './AppShell';
import { InboxPage } from '../features/inbox/InboxPage';

const SummaryPage = lazy(() => import('../features/summary/SummaryPage').then(m => ({ default: m.SummaryPage })));
const ContactsPage = lazy(() => import('../features/contacts/ContactsPage').then(m => ({ default: m.ContactsPage })));
const ChannelsPage = lazy(() => import('../features/channels/ChannelsPage').then(m => ({ default: m.ChannelsPage })));
const AssistantPage = lazy(() => import('../features/assistant/AssistantPage').then(m => ({ default: m.AssistantPage })));
const SystemPage = lazy(() => import('../features/system/SystemPage').then(m => ({ default: m.SystemPage })));
const SettingsPage = lazy(() => import('../features/settings/SettingsPage').then(m => ({ default: m.SettingsPage })));
const ProvidersPage = lazy(() => import('../features/providers/ProvidersPage').then(m => ({ default: m.ProvidersPage })));
const RoutingPage = lazy(() => import('../features/providers/RoutingPage').then(m => ({ default: m.RoutingPage })));

export function createAppQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false }
    }
  });
}

const defaultQueryClient = createAppQueryClient();

export default function App({ queryClient = defaultQueryClient }: { queryClient?: QueryClient } = {}) {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename="/inbox">
        <AppShell>
          <Suspense fallback={<div className="section-placeholder"><p>Cargando…</p></div>}>
            <Routes>
              <Route path="/" element={<InboxPage />} />
              <Route path="/summary" element={<SummaryPage />} />
              <Route path="/:conversationId" element={<InboxPage />} />
              <Route path="/contacts" element={<ContactsPage />} />
              <Route path="/channels" element={<ChannelsPage />} />
              <Route path="/assistant" element={<AssistantPage />} />
              <Route path="/assistant/providers" element={<ProvidersPage />} />
              <Route path="/assistant/routing" element={<RoutingPage />} />
              <Route path="/system" element={<SystemPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </AppShell>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
