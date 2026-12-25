import type postgres from "postgres";
import type { Journal, Recording } from "./recorder.js";

/**
 * Meetings not saved yet, in the database (docs/rethink/REVIEW.md R3): every line as it is said.
 * saveMeeting removes a draft in the same transaction that stores its meeting, so what is still
 * here when the server starts was cut off by a crash or a restart, and is processed then.
 */
export class Drafts implements Journal {
  /** Writes of one meeting happen in order; a failed one is not fatal, the call goes on. */
  private readonly tail = new Map<string, Promise<unknown>>();
  private warned = false;

  constructor(private readonly sql: postgres.Sql) {}

  started(rec: Recording): void {
    this.queue(rec.id, () => this.sql`insert into public.meeting_drafts (id, office_id, call_id, zone_id, started_at, attendees)
      values (${rec.id}, ${rec.office}, ${rec.callId}, ${rec.zoneId}, to_timestamp(${rec.startedAt / 1000}), ${[...rec.attendees]}::text[]) on conflict (id) do nothing`);
  }

  said(rec: Recording, n: number): void {
    const l = rec.lines[n];
    this.queue(rec.id, () => this.sql`insert into public.meeting_draft_lines (draft_id, n, speaker_id, speaker, text, at)
      values (${rec.id}, ${n}, ${l.speakerId}, ${l.speaker}, ${l.text}, to_timestamp(${l.at / 1000}))
      on conflict (draft_id, n) do update set text = excluded.text`);
  }

  attended(rec: Recording): void {
    const attendees = [...rec.attendees];
    this.queue(rec.id, () => this.sql`update public.meeting_drafts set attendees = ${attendees}::text[] where id = ${rec.id}`);
  }

  /** Wait until everything said in this meeting is written (or has failed to be). */
  async settled(id: string): Promise<void> {
    await this.tail.get(id);
    this.tail.delete(id);
  }

  /** The meetings a crash cut off. Call once, at start, when no call can be live. */
  async leftover(): Promise<Recording[]> {
    const drafts = await this.sql`select id, office_id, call_id, zone_id, started_at, attendees from public.meeting_drafts order by started_at`;
    const out: Recording[] = [];
    for (const d of drafts) {
      const lines = await this.sql`select speaker_id, speaker, text, at from public.meeting_draft_lines where draft_id = ${d.id} order by at, n`;
      if (!lines.length) {
        await this.sql`delete from public.meeting_drafts where id = ${d.id}`;
        continue;
      }
      out.push({
        id: d.id, office: d.office_id, callId: d.call_id, zoneId: d.zone_id, startedAt: (d.started_at as Date).getTime(), attendees: new Set(d.attendees as string[]),
        lines: lines.map((l) => ({ speakerId: l.speaker_id, speaker: l.speaker, text: l.text, at: (l.at as Date).getTime() })),
      });
    }
    return out;
  }

  private queue(id: string, write: () => Promise<unknown>): void {
    const next = (this.tail.get(id) ?? Promise.resolve()).then(write).catch(() => {
      if (!this.warned) console.warn("[meetings] could not write a meeting down as it happens; its notes still come from memory");
      this.warned = true;
    });
    this.tail.set(id, next);
  }
}
