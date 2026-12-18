export default function Pagination({ meta, onPage }) {
  if (!meta || meta.totalPages <= 1) {
    return meta ? <p className="pagination">{meta.total} resource{meta.total === 1 ? '' : 's'}</p> : null;
  }

  return (
    <nav className="pagination" aria-label="Pages">
      <button className="secondary" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
        Previous
      </button>
      <span>
        Page {meta.page} of {meta.totalPages} ({meta.total} resources)
      </span>
      <button className="secondary" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}>
        Next
      </button>
    </nav>
  );
}
