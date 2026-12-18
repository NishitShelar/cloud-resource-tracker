import { formatCents } from '../format.js';

export default function SummaryCards({ summary }) {
  if (!summary) return null;
  const { totalActive, expiringWithin24h, expired, monthlyCostCents } = summary;

  return (
    <section className="cards" aria-label="Summary">
      <Card label="Active" value={totalActive} />
      <Card label="Expiring within 24h" value={expiringWithin24h} tone={expiringWithin24h > 0 ? 'warn' : undefined} />
      <Card label="Expired, not released" value={expired} tone={expired > 0 ? 'bad' : undefined} />
      <Card label="Est. monthly cost" value={formatCents(monthlyCostCents.total)}>
        <ul className="breakdown">
          {Object.entries(monthlyCostCents.byEnvironment).map(([environment, cents]) => (
            <li key={environment}>
              <span>{environment}</span> <span>{formatCents(cents)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

function Card({ label, value, tone, children }) {
  return (
    <div className={`card ${tone ?? ''}`}>
      <div className="card-label">{label}</div>
      <div className="card-value">{value}</div>
      {children}
    </div>
  );
}
