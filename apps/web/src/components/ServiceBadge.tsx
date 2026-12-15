import { type ServiceId, serviceLabel } from '../api';

export function ServiceBadge({ service }: { service: ServiceId }) {
  return (
    <span className="ml-1 rounded border border-line bg-surface px-[5px] py-px text-[10px] font-semibold text-sub">
      {serviceLabel[service]}
    </span>
  );
}
