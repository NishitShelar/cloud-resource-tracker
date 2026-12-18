import { useCallback, useState } from 'react';
import { useResources } from './hooks/useResources.js';
import { useActor } from './hooks/useActor.js';
import { describeError } from './api/client.js';
import SummaryCards from './components/SummaryCards.jsx';
import Filters, { DEFAULT_FILTERS } from './components/Filters.jsx';
import ResourceTable from './components/ResourceTable.jsx';
import Pagination from './components/Pagination.jsx';
import ResourceForm from './components/ResourceForm.jsx';
import ExtendDialog from './components/ExtendDialog.jsx';
import ReleaseDialog from './components/ReleaseDialog.jsx';
import HistoryDrawer from './components/HistoryDrawer.jsx';

export default function App() {
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const { rows, meta, summary, loading, error, reload } = useResources(filters);
  const [actor, rawActor, setActor] = useActor();
  const [dialog, setDialog] = useState(null); // { kind: 'create' | 'edit' | 'extend' | 'release' | 'history', resource? }

  const closeDialog = useCallback(() => setDialog(null), []);
  const finished = useCallback(() => {
    setDialog(null);
    reload();
  }, [reload]);

  const needName = 'Enter your name at the top first';

  function renderActions(resource) {
    const open = (kind) => () => setDialog({ kind, resource });
    const released = resource.status === 'released';
    return (
      <>
        <button className="secondary" onClick={open('history')}>History</button>
        {!released && (
          <>
            <button className="secondary" onClick={open('edit')} disabled={!actor} title={actor ? '' : needName}>Edit</button>
            <button className="secondary" onClick={open('extend')} disabled={!actor} title={actor ? '' : needName}>Extend</button>
            <button className="danger" onClick={open('release')} disabled={!actor} title={actor ? '' : needName}>Release</button>
          </>
        )}
      </>
    );
  }

  const dialogProps = { actor, onDone: finished, onStale: reload, onClose: closeDialog };

  return (
    <main className="app">
      <header className="top">
        <div>
          <h1>Cloud Resource Tracker</h1>
          <p className="subtitle">Who has claimed which temporary resources, and when they expire.</p>
        </div>
        <div className="who">
          <label>
            Your name (recorded in the history)
            <input value={rawActor} onChange={(event) => setActor(event.target.value)} maxLength={100} placeholder="e.g. priya" />
          </label>
          <button onClick={() => setDialog({ kind: 'create' })} disabled={!actor} title={actor ? '' : needName}>
            Claim a resource
          </button>
        </div>
      </header>

      {error && (
        <div className="banner error" role="alert">
          <span>{describeError(error)}</span>
          <button onClick={reload}>Retry</button>
        </div>
      )}

      <SummaryCards summary={summary} />
      <Filters filters={filters} onApply={setFilters} />
      <ResourceTable rows={rows} loading={loading} renderActions={renderActions} />
      <Pagination meta={meta} onPage={(page) => setFilters((previous) => ({ ...previous, page }))} />

      {dialog?.kind === 'create' && <ResourceForm {...dialogProps} />}
      {dialog?.kind === 'edit' && <ResourceForm resource={dialog.resource} {...dialogProps} />}
      {dialog?.kind === 'extend' && <ExtendDialog resource={dialog.resource} {...dialogProps} />}
      {dialog?.kind === 'release' && <ReleaseDialog resource={dialog.resource} {...dialogProps} />}
      {dialog?.kind === 'history' && <HistoryDrawer resource={dialog.resource} onClose={closeDialog} />}
    </main>
  );
}
