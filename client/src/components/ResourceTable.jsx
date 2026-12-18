import { formatCents, formatDateTime } from '../format.js';

const BADGES = {
  ok: ['OK', 'ok'],
  expiring: ['Expiring soon', 'warn'],
  expired: ['Expired', 'bad'],
};

function StatusBadge({ resource }) {
  if (resource.status === 'released') return <span className="badge released">Released</span>;
  const [label, tone] = BADGES[resource.expiryState];
  return <span className={`badge ${tone}`}>{label}</span>;
}

/** Actions are passed in so this component stays a plain table. */
export default function ResourceTable({ rows, loading, renderActions }) {
  if (rows.length === 0) {
    return <p className="empty">{loading ? 'Loading…' : 'No resources match these filters.'}</p>;
  }

  return (
    <div className={`table-wrap ${loading ? 'dimmed' : ''}`}>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Env</th>
            <th>Type</th>
            <th>Owner</th>
            <th>Purpose</th>
            <th className="num">Cost / mo</th>
            <th>Expires</th>
            <th>Status</th>
            {renderActions && <th>Actions</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((resource) => (
            <tr key={resource.id}>
              <td className="mono">{resource.resourceName}</td>
              <td>
                <span className={`env ${resource.environment}`}>{resource.environment}</span>
              </td>
              <td>{resource.type}</td>
              <td>{resource.owner}</td>
              <td className="purpose">{resource.purpose}</td>
              <td className="num">{formatCents(resource.monthlyCostCents)}</td>
              <td>{formatDateTime(resource.expiresAt)}</td>
              <td>
                <StatusBadge resource={resource} />
              </td>
              {renderActions && <td className="actions">{renderActions(resource)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
