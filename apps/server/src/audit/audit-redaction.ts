import type { OutputFinding } from '@dadeul/privacy-guard';

/** What the owner's audit view keeps of an output filter finding (spec 018 FR-004, A-02). */
export interface AuditFinding {
  kind: OutputFinding['kind'];
  label: string;
  /** For `disclosure`: the card field name, never its value. */
  field?: string;
}

/**
 * Strip findings down to kind, label and field name before they are stored. Matched values and
 * positions are dropped, so text copied from other rooms (`other_room` spans), redacted phone
 * numbers and card values never reach the audit table, not even for the owner.
 */
export function toAuditFindings(findings: readonly OutputFinding[]): AuditFinding[] {
  const seen = new Set<string>();
  const out: AuditFinding[] = [];
  for (const f of findings) {
    const entry: AuditFinding = { kind: f.kind, label: f.label };
    if (f.field !== undefined) entry.field = f.field;
    const key = `${entry.kind}\u0000${entry.label}\u0000${entry.field ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}
