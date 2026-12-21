/**
 * App-icon tiles for the AI assistant services. MVP decision 2026-12-21: the owner accepts the
 * brand-guideline risk and shows each service's own App Store icon (128px copies in
 * public/service-icons). Agents that live inside a bigger app use that app's icon: Duet → Claude,
 * Spark → Gemini, dots → ChatGPT. Unknown services fall back to their initial.
 */
const images: Record<string, string> = {
  pickle: 'pickle',
  keyring: 'keyring',
  muse: 'muse',
  duet: 'claude',
  spark: 'gemini',
  dots: 'chatgpt',
  claude: 'claude',
  chatgpt: 'chatgpt',
  gemini: 'gemini',
};

/** Maps a provider id or display name ("Claude", "피클") to an icon key. */
const byName: Record<string, string> = {
  피클: 'pickle',
  키링: 'keyring',
  닷츠: 'dots',
  뮤즈: 'muse',
  듀엣: 'duet',
  스파크: 'spark',
  openai: 'chatgpt',
};

export function serviceIconKey(idOrName: string): string | null {
  const key = idOrName.trim();
  const lower = key.toLowerCase();
  if (images[lower]) return lower;
  return byName[key] ?? byName[lower] ?? null;
}

export function ServiceIcon({ service, size = 20 }: { service: string; size?: number }) {
  const key = serviceIconKey(service);
  const radius = Math.round(size * 0.24);
  const image = key ? images[key] : undefined;
  if (!image)
    return (
      <span
        aria-hidden="true"
        className="inline-flex shrink-0 items-center justify-center bg-fill font-semibold text-sub-chip"
        style={{ width: size, height: size, borderRadius: radius, fontSize: size * 0.5 }}
      >
        {service.trim().charAt(0).toUpperCase() || '?'}
      </span>
    );
  return (
    <img
      src={`/service-icons/${image}.png`}
      alt=""
      aria-hidden="true"
      data-service={key}
      width={size}
      height={size}
      draggable={false}
      className="shrink-0 border border-line/70 object-cover"
      style={{ width: size, height: size, borderRadius: radius }}
    />
  );
}
