interface ConfirmedItem {
  /** A stable logical key. Projections of the same source share this key. */
  key: string;
  expiresAt: Date | null;
}

interface ActiveRule {
  expiresAt: Date;
  revokedAt: Date | null;
}

/** Inputs come from the owner's confirmed, live records, excluding candidates and deletions. */
export function knowledgeLevel(
  items: readonly ConfirmedItem[],
  rules: readonly ActiveRule[],
  now: Date,
) {
  const liveKeys = new Set(
    items.filter((item) => item.expiresAt === null || item.expiresAt > now).map((item) => item.key),
  );
  const confirmed_items = liveKeys.size;
  const active_rules = rules.filter(
    (rule) => rule.revokedAt === null && rule.expiresAt > now,
  ).length;
  const stitches = Math.min(5, Math.ceil((confirmed_items + active_rules) / 2));
  const label =
    stitches === 0
      ? '아직 몰라요'
      : stitches < 3
        ? '조금 알아요'
        : stitches < 5
          ? '잘 알아요'
          : '아주 잘 알아요';
  return { stitches, label, confirmed_items, active_rules };
}
