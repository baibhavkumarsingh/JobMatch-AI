import type { ComponentHealth, ContextStatus } from '../core/types/health';

interface StatusRowProps {
  title: string;
  health: ComponentHealth;
}

const STATUS_LABELS: Record<ContextStatus, string> = {
  idle: 'Not Checked',
  checking: 'Checking...',
  healthy: 'Connected',
  degraded: 'Degraded',
  unavailable: 'Unavailable',
};

export function StatusRow({ title, health }: StatusRowProps) {
  return (
    <section className="status-card" aria-label={title}>
      <div className="status-card-top">
        <h2 className="status-card-title">{title}</h2>
        <span className={`badge badge-${health.status}`}>
          {STATUS_LABELS[health.status]}
        </span>
      </div>
      <p className="status-card-message">{health.message}</p>
      <div className="status-card-meta">
        {health.latencyMs !== undefined && <span>Latency: {health.latencyMs} ms</span>}
        <span>Checked: {new Date(health.timestamp).toLocaleTimeString()}</span>
      </div>
    </section>
  );
}
