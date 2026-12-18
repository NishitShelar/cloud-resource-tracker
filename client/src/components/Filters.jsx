import { useState } from 'react';

export const DEFAULT_FILTERS = {
  page: 1,
  limit: 20,
  status: 'active',
  expiryState: '',
  environment: '',
  type: '',
  owner: '',
  search: '',
  sort: 'expiresAt',
};

export default function Filters({ filters, onApply }) {
  // Edits stay in a draft until "Apply", so typing does not fire a request per keystroke.
  const [draft, setDraft] = useState(filters);
  const set = (field) => (event) => setDraft((previous) => ({ ...previous, [field]: event.target.value }));

  // The API only accepts an expiry-state filter together with status=active.
  const expiryDisabled = draft.status !== 'active';

  function submit(event) {
    event.preventDefault();
    onApply({ ...draft, expiryState: expiryDisabled ? '' : draft.expiryState, page: 1 });
  }

  function reset() {
    setDraft(DEFAULT_FILTERS);
    onApply(DEFAULT_FILTERS);
  }

  return (
    <form className="filters" onSubmit={submit}>
      <label>
        Status
        <select value={draft.status} onChange={set('status')}>
          <option value="active">Active</option>
          <option value="released">Released</option>
          <option value="all">All</option>
        </select>
      </label>
      <label>
        Expiry
        <select value={expiryDisabled ? '' : draft.expiryState} onChange={set('expiryState')} disabled={expiryDisabled}>
          <option value="">Any</option>
          <option value="ok">OK</option>
          <option value="expiring">Expiring within 24h</option>
          <option value="expired">Expired</option>
        </select>
      </label>
      <label>
        Environment
        <select value={draft.environment} onChange={set('environment')}>
          <option value="">Any</option>
          <option value="dev">dev</option>
          <option value="staging">staging</option>
          <option value="prod">prod</option>
        </select>
      </label>
      <label>
        Type
        <select value={draft.type} onChange={set('type')}>
          <option value="">Any</option>
          <option value="vm">vm</option>
          <option value="database">database</option>
          <option value="cluster">cluster</option>
          <option value="redis">redis</option>
          <option value="other">other</option>
        </select>
      </label>
      <label>
        Owner
        <input value={draft.owner} onChange={set('owner')} maxLength={100} placeholder="exact name" />
      </label>
      <label>
        Name starts with
        <input value={draft.search} onChange={set('search')} maxLength={63} />
      </label>
      <label>
        Sort
        <select value={draft.sort} onChange={set('sort')}>
          <option value="expiresAt">Soonest expiry</option>
          <option value="-expiresAt">Latest expiry</option>
          <option value="resourceName">Name A-Z</option>
          <option value="-resourceName">Name Z-A</option>
          <option value="-createdAt">Newest</option>
          <option value="createdAt">Oldest</option>
        </select>
      </label>
      <div className="filter-actions">
        <button type="submit">Apply</button>
        <button type="button" className="secondary" onClick={reset}>
          Reset
        </button>
      </div>
    </form>
  );
}
