/**
 * At most `max` of something per `windowMs` for one key (a session, a person, an address).
 * In memory: the office is one process.
 */
export class RateLimit {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly max: number, private readonly windowMs: number, private readonly now: () => number = Date.now) {}

  /** Counts this one and says whether it is within the limit; refused ones do not count. */
  allow(key: string): boolean {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    const ok = recent.length < this.max;
    if (ok) recent.push(now);
    if (recent.length) this.hits.set(key, recent);
    else this.hits.delete(key);
    if (this.hits.size > 5000) this.sweep(now);
    return ok;
  }

  forget(key: string): void {
    this.hits.delete(key);
  }

  private sweep(now: number): void {
    for (const [key, times] of this.hits) if (!times.some((t) => now - t < this.windowMs)) this.hits.delete(key);
  }
}
