import { z } from "zod";

/**
 * What a visitor may send the developer from the site (2026-12-28): a request for access for their
 * team, feedback on the demo, or a message. Checked here, on the page and on the server alike.
 */
export const NOTE_KINDS = ["access", "feedback", "contact"] as const;
export const NoteKind = z.enum(NOTE_KINDS);
export type NoteKind = z.infer<typeof NoteKind>;

export const NOTE_LABEL: Record<NoteKind, string> = {
  access: "Request access for my team",
  feedback: "Give feedback",
  contact: "Contact the developer",
};

export const NOTE_MAX = 2000;

export const VisitorNote = z
  .object({
    kind: NoteKind,
    name: z.string().trim().max(80).default(""),
    email: z.union([z.literal(""), z.string().trim().max(200).pipe(z.email())]).default(""),
    /** For access: the team, and how many they are. */
    team: z.string().trim().max(120).default(""),
    message: z.string().trim().max(NOTE_MAX).default(""),
    /** Where on the site it was sent from ("/demo", "/office/clients"). */
    page: z.string().max(200).default(""),
    /** Left empty by people; a field only form-filling robots see. */
    website: z.string().max(0).default(""),
  })
  .superRefine((note, ctx) => {
    if (note.kind !== "feedback" && !note.email) ctx.addIssue({ code: "custom", path: ["email"], message: "an email address, so the developer can write back" });
    if (note.kind !== "access" && note.message.length < 2) ctx.addIssue({ code: "custom", path: ["message"], message: "a message" });
  });
export type VisitorNote = z.infer<typeof VisitorNote>;

/** A signed-in person's own request for an office, as GET /notes/mine tells it: the latest, or none. */
export const MyRequest = z.object({ sentAt: z.string(), status: z.enum(["new", "done"]), team: z.string() }).nullable();
export type MyRequest = z.infer<typeof MyRequest>;
