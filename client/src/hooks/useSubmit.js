import { useCallback, useState } from 'react';
import { isStaleError } from '../api/client.js';

/**
 * Runs one write action for a dialog: tracks "busy", keeps the error to show, and on success calls onDone.
 * If the error means "what you are looking at is out of date" (someone else changed it), onStale
 * refreshes the list behind the dialog while the dialog explains what happened.
 */
export function useSubmit(action, { onDone, onStale }) {
  const [state, setState] = useState({ busy: false, error: null });

  const submit = useCallback(
    async (...args) => {
      setState({ busy: true, error: null });
      try {
        const result = await action(...args);
        onDone(result);
      } catch (error) {
        setState({ busy: false, error });
        if (isStaleError(error)) onStale?.();
      }
    },
    [action, onDone, onStale],
  );

  return { submit, busy: state.busy, error: state.error };
}
