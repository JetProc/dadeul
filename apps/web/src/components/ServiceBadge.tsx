import { type ServiceId, serviceLabel } from '../api';

export function ServiceBadge({ service }: { service: ServiceId }) {
  return (
    <span className="felt-chip ml-1 rounded border border-line bg-surface px-2 py-1 text-meta font-semibold text-sub">
      {serviceLabel[service]}
    </span>
  );
}
