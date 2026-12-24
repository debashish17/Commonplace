import type { Drafts } from "./drafts.js";
import type { MeetingResult } from "./pipeline.js";
import type { Recording } from "./recorder.js";

/**
 * Finished meetings on their way to becoming notes (REVIEW.md R3). Processing can fail (the
 * database or the model is away), so a meeting stays here until it is saved: tried at once, then
 * after a minute, five and fifteen. Only the last try accepts the offline note-taker instead of
 * the model. It outlives the office room, which closes when the last person leaves.
 */
export type QueueEvent =
  | { type: "saved"; rec: Recording; result: MeetingResult }
  /** Not saved yet; it will be tried again. */
  | { type: "delayed"; rec: Recording }
  /** Every try failed. What was said is still in the database, and is tried again at the next start. */
  | { type: "failed"; rec: Recording };

export const RETRY_AFTER_MS = [60_000, 5 * 60_000, 15 * 60_000];

export class MeetingQueue {
  readonly listeners = new Set<(event: QueueEvent) => void>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly working = new Set<Promise<void>>();

  constructor(
    private readonly process: (rec: Recording, last: boolean) => Promise<MeetingResult>,
    readonly drafts: Pick<Drafts, "settled" | "leftover"> | null = null,
    private readonly retryAfter: readonly number[] = RETRY_AFTER_MS,
  ) {}

  add(rec: Recording): void {
    this.attempt(rec, 0);
  }

  /** At start: process what a crash or restart cut off. */
  async recover(): Promise<number> {
    const left = (await this.drafts?.leftover()) ?? [];
    for (const rec of left) this.add(rec);
    return left.length;
  }

  /** Wait for the work in hand (the server is stopping). Waiting retries stay in the database. */
  async close(): Promise<void> {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    await Promise.all(this.working);
  }

  private attempt(rec: Recording, tried: number): void {
    const last = tried >= this.retryAfter.length;
    const work = (async () => {
      await this.drafts?.settled(rec.id);
      try {
        const result = await this.process(rec, last);
        this.tell({ type: "saved", rec, result });
      } catch {
        // Never log the transcript or the records.
        if (last) return this.tell({ type: "failed", rec });
        if (tried === 0) this.tell({ type: "delayed", rec });
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          this.attempt(rec, tried + 1);
        }, this.retryAfter[tried]);
        timer.unref?.();
        this.timers.add(timer);
      }
    })();
    this.working.add(work);
    void work.finally(() => this.working.delete(work));
  }

  private tell(event: QueueEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
