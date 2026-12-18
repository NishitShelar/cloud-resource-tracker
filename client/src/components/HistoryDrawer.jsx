import { useEffect, useState } from 'react';
import Modal from './Modal.jsx';
import { getHistory, describeError } from '../api/client.js';
import { formatCents, formatDateTime } from '../format.js';

const DATE_FIELDS = new Set(['expiresAt', 'releasedAt']);

function showValue(field, value) {
  if (value === null || value === undefined) return '—';
  if (DATE_FIELDS.has(field)) return formatDateTime(value);
  if (field === 'monthlyCostCents') return formatCents(value);
  return String(value);
}

export default function HistoryDrawer({ resource, onClose }) {
  const [state, setState] = useState({ entries: null, error: null });

  useEffect(() => {
    let cancelled = false;
    getHistory(resource.id)
      .then((result) => !cancelled && setState({ entries: result.data, error: null }))
      .catch((error) => !cancelled && setState({ entries: null, error }));
    return () => {
      cancelled = true;
    };
  }, [resource.id]);

  return (
    <Modal title={`History: ${resource.resourceName}`} onClose={onClose} variant="drawer">
      {state.error && <p className="form-error" role="alert">{describeError(state.error)}</p>}
      {!state.entries && !state.error && <p>Loading…</p>}
      {state.entries && (
        <ol className="history">
          {state.entries.map((entry, index) => (
            <li key={index}>
              <div className="history-head">
                <strong>{entry.action}</strong> by {entry.actor}
                <span className="when">{formatDateTime(entry.at)}</span>
              </div>
              {entry.changes.length > 0 && (
                <ul>
                  {entry.changes.map((change) => (
                    <li key={change.field}>
                      {change.field}: {showValue(change.field, change.from)} → {showValue(change.field, change.to)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}
