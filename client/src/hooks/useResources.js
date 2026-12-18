import { useCallback, useEffect, useRef, useState } from 'react';
import { listResources, getSummary } from '../api/client.js';

/**
 * Loads the table page and the summary numbers together, and reloads when filters change
 * or when reload() is called (after any change the user makes).
 */
export function useResources(filters) {
  const [state, setState] = useState({ rows: [], meta: null, summary: null, loading: true, error: null });
  const latestRequest = useRef(0);
  const filtersKey = JSON.stringify(filters);

  const reload = useCallback(async () => {
    const requestNumber = ++latestRequest.current;
    setState((previous) => ({ ...previous, loading: true, error: null }));
    try {
      const [list, summary] = await Promise.all([listResources(JSON.parse(filtersKey)), getSummary()]);
      // A newer request has started since: drop this older answer so the screen never goes backwards.
      if (requestNumber !== latestRequest.current) return;
      setState({ rows: list.data, meta: list.meta, summary: summary.data, loading: false, error: null });
    } catch (error) {
      if (requestNumber !== latestRequest.current) return;
      setState((previous) => ({ ...previous, loading: false, error }));
    }
  }, [filtersKey]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { ...state, reload };
}
