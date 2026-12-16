/**
 * Failed exchanges per source address (spec 023 FR-011): more than `perMinute` failures within a
 * minute locks the address for `lockMs`. In memory only and forgotten after the lock, so addresses
 * are kept at most 15 minutes (privacy impact table).
 */
export class AddressLock {
  private readonly entries = new Map<
    string,
    { start: number; failures: number; lockedUntil: number }
  >();

  constructor(
    private readonly perMinute: number,
    private readonly lockMs: number,
    private readonly now: () => number,
  ) {}

  /** Seconds until the address may try again, or 0. */
  retryAfter(address: string): number {
    const entry = this.entries.get(address);
    const now = this.now();
    if (!entry || entry.lockedUntil <= now) return 0;
    return Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000));
  }

  fail(address: string): void {
    const now = this.now();
    let entry = this.entries.get(address);
    if (!entry || (now - entry.start >= 60_000 && entry.lockedUntil <= now)) {
      entry = { start: now, failures: 0, lockedUntil: 0 };
      this.entries.set(address, entry);
      if (this.entries.size > 10_000) this.sweep(now);
    }
    entry.failures += 1;
    if (entry.failures > this.perMinute) entry.lockedUntil = now + this.lockMs;
  }

  private sweep(now: number): void {
    for (const [key, e] of this.entries)
      if (now - e.start >= 60_000 && e.lockedUntil <= now) this.entries.delete(key);
  }
}
