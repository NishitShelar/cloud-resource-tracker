import { useState } from 'react';
import Modal from './Modal.jsx';
import ErrorNote from './ErrorNote.jsx';
import { useSubmit } from '../hooks/useSubmit.js';
import { extendResource } from '../api/client.js';
import { formatDateTime, localInputToIso, toLocalInputValue } from '../format.js';

const DAY = 86_400_000;

export default function ExtendDialog({ resource, actor, onDone, onStale, onClose }) {
  const now = Date.now();
  // Suggest a week past the later of "now" and the current expiry, but never past the 90-day limit.
  const base = Math.max(now, new Date(resource.expiresAt).getTime());
  const suggested = Math.min(base + 7 * DAY, now + 90 * DAY);
  const [value, setValue] = useState(toLocalInputValue(new Date(suggested)));

  const { submit, busy, error } = useSubmit(
    () => extendResource(resource.id, { version: resource.version, expiresAt: localInputToIso(value) }, actor),
    { onDone, onStale },
  );

  return (
    <Modal title={`Extend ${resource.resourceName}`} onClose={onClose}>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <p>Currently expires: <strong>{formatDateTime(resource.expiresAt)}</strong></p>
        <label>
          New expiry (at most 90 days from now)
          <input
            type="datetime-local"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            min={toLocalInputValue(new Date(base))}
            max={toLocalInputValue(new Date(now + 90 * DAY))}
            required
            autoFocus
          />
        </label>
        <ErrorNote error={error} />
        <div className="form-actions">
          <button type="submit" disabled={busy}>{busy ? 'Extending…' : 'Extend'}</button>
        </div>
      </form>
    </Modal>
  );
}
