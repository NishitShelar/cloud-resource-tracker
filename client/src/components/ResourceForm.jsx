import { useState } from 'react';
import Modal from './Modal.jsx';
import ErrorNote from './ErrorNote.jsx';
import { useSubmit } from '../hooks/useSubmit.js';
import { createResource, updateResource } from '../api/client.js';
import { buildEditChanges } from '../rules.js';
import { centsToDollars, dollarsToCents, localInputToIso, toLocalInputValue } from '../format.js';

const DAY = 86_400_000;

/** One form for both "claim a resource" (no resource given) and "edit" (resource given). */
export default function ResourceForm({ resource, actor, onDone, onStale, onClose }) {
  const editing = Boolean(resource);
  const now = Date.now();

  const [values, setValues] = useState({
    resourceName: resource?.resourceName ?? '',
    environment: resource?.environment ?? 'dev',
    type: resource?.type ?? 'vm',
    owner: resource?.owner ?? actor,
    purpose: resource?.purpose ?? '',
    cost: resource ? centsToDollars(resource.monthlyCostCents) : '0.00',
    expiresAt: toLocalInputValue(new Date(now + 7 * DAY)),
  });
  const [localMessage, setLocalMessage] = useState(null);
  const set = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.value }));

  const { submit, busy, error } = useSubmit(
    (action) => action(),
    { onDone, onStale },
  );

  function onSubmit(event) {
    event.preventDefault();
    setLocalMessage(null);

    const monthlyCostCents = dollarsToCents(values.cost);
    if (monthlyCostCents === null) {
      return setLocalMessage('Cost must be an amount like 45 or 45.50.');
    }

    if (!editing) {
      return submit(() =>
        createResource(
          {
            resourceName: values.resourceName,
            environment: values.environment,
            type: values.type,
            owner: values.owner,
            purpose: values.purpose,
            monthlyCostCents,
            expiresAt: localInputToIso(values.expiresAt),
          },
          actor,
        ),
      );
    }

    // Send only what changed; the server needs the version we were looking at.
    const changes = buildEditChanges(resource, values, monthlyCostCents);

    if (Object.keys(changes).length === 0) {
      return setLocalMessage('Nothing to save: no field was changed.');
    }
    return submit(() => updateResource(resource.id, { version: resource.version, ...changes }, actor));
  }

  return (
    <Modal title={editing ? `Edit ${resource.resourceName}` : 'Claim a resource'} onClose={onClose}>
      <form className="form" onSubmit={onSubmit}>
        {!editing && (
          <>
            <label>
              Resource name
              <input value={values.resourceName} onChange={set('resourceName')} required autoFocus placeholder="payments-api" />
            </label>
            <label>
              Environment
              <select value={values.environment} onChange={set('environment')}>
                <option value="dev">dev</option>
                <option value="staging">staging</option>
                <option value="prod">prod</option>
              </select>
            </label>
          </>
        )}
        <label>
          Type
          <select value={values.type} onChange={set('type')}>
            <option value="vm">vm</option>
            <option value="database">database</option>
            <option value="cluster">cluster</option>
            <option value="redis">redis</option>
            <option value="other">other</option>
          </select>
        </label>
        <label>
          Owner
          <input value={values.owner} onChange={set('owner')} required maxLength={100} />
        </label>
        <label>
          Purpose
          <textarea value={values.purpose} onChange={set('purpose')} required maxLength={500} rows={3} />
        </label>
        <label>
          Estimated monthly cost (USD)
          <input value={values.cost} onChange={set('cost')} required inputMode="decimal" />
        </label>
        {!editing && (
          <label>
            Expires at (up to 90 days from now)
            <input
              type="datetime-local"
              value={values.expiresAt}
              onChange={set('expiresAt')}
              min={toLocalInputValue(new Date(now))}
              max={toLocalInputValue(new Date(now + 90 * DAY))}
              required
            />
          </label>
        )}
        {editing && <p className="hint">The name and environment cannot be changed. To change the expiry, use Extend.</p>}

        <ErrorNote error={error} localMessage={localMessage} />
        <div className="form-actions">
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Claim resource'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
