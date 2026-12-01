import { useQuery } from '@tanstack/react-query';
import { getSession, PanelApiError } from '../features/inbox/api';

export function usePanelSession({ watchRecovery = false } = {}) {
  return useQuery({
    queryKey: ['panel-session'],
    queryFn: ({ signal }) => getSession(signal),
    staleTime: 30_000,
    retry: false,
    retryOnMount: false,
    refetchOnReconnect: false,
    refetchOnMount: query => !query.state.data?.recovery,
    refetchInterval: query => {
      if (!watchRecovery || query.state.data?.recovery) return false;
      const { data, error } = query.state;
      const unavailable = error instanceof PanelApiError && (error.status === 0 || error.status >= 500);
      return data || unavailable ? 10_000 : false;
    }
  });
}
