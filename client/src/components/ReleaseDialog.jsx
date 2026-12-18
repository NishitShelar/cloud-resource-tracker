import { useState } from 'react';
import Modal from './Modal.jsx';
import ErrorNote from './ErrorNote.jsx';
import { useSubmit } from '../hooks/useSubmit.js';
import { releaseResource } from '../api/client.js';
import { isReleaseConfirmed } from '../rules.js';

export default function ReleaseDialog({ resource, actor, onDone, onStale, onClose }) {
  const [typed, setTyped] = useState('');
  const isProd = resource.environment === 'prod';
  // Prod is the one place a slip is expensive, so the person must type the name to confirm.
  const confirmed = isReleaseConfirmed(resource, typed);

  const { submit, busy, error } = useSubmit(
    () => releaseResource(resource.id, { version: resource.version }, actor),
    { onDone, onStale },
  );

  return (
    <Modal title={`Release ${resource.resourceName}`} onClose={onClose}>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          if (confirmed) submit();
        }}
      >
        <p>
          This resource is owned by <strong>{resource.owner}</strong>
          {resource.owner !== actor && ' (not you)'}. Releasing marks it as shut down and locks it: it can no longer be
          edited or extended. The name becomes available again.
        </p>
        {isProd && (
          <label>
            This is a <strong>prod</strong> resource. Type <code>{resource.resourceName}</code> to confirm
            <input value={typed} onChange={(event) => setTyped(event.target.value)} autoFocus autoComplete="off" />
          </label>
        )}
        <ErrorNote error={error} />
        <div className="form-actions">
          <button type="submit" className="danger" disabled={busy || !confirmed}>
            {busy ? 'Releasing…' : 'Release resource'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
