import type postgres from "postgres";
import type { IngestRequest } from "@office/shared";
import { asPerson } from "../access/asPerson.js";
import { AskError } from "../ask/http.js";
import { syncBrain } from "../brain/writer.js";
import { clip } from "../sync.js";
import { extractText, kindOf } from "./extract.js";

/**
 * Ingest an uploaded document (M8). The browser uploads to the private "documents" bucket in the
 * person's own folder; the server then reads it back *with that person's sign-in* (so storage
 * policies apply), extracts the text, saves it and rewrites the brain. Text is never logged.
 */
export type StorageEnv = { url: string; anonKey: string };
/** The bucket refuses larger files too; this holds when its settings change. */
const BYTES_MAX = 10 * 1024 * 1024;

export async function ingestDocument(sql: postgres.Sql, storage: StorageEnv, token: string, personId: string, req: IngestRequest, fetchImpl: typeof fetch = fetch): Promise<{ id: string; chars: number }> {
  if (!req.path.startsWith(`${personId}/`)) throw new AskError(403, "not your upload");
  if (!kindOf(req.name)) throw new AskError(400, "upload a PDF, a Word .docx, or a text file");
  const office = await asPerson(sql, personId, async (tx) => {
    const [me] = await tx`select public.my_role() as role, public.my_office() as office, public.in_demo() as demo`;
    if (me?.demo) throw new AskError(403, "a demo office takes no files");
    if (me?.role !== "admin" && me?.role !== "member") return null;
    if (!req.clientId) return me.office as string;
    const [c] = await tx`select public.can_see_client(${req.clientId}) as ok`;
    return c?.ok ? (me.office as string) : null;
  });
  if (!office) throw new AskError(403, "you may not add documents here");
  const res = await fetchImpl(`${storage.url}/storage/v1/object/authenticated/documents/${req.path.split("/").map(encodeURIComponent).join("/")}`, {
    headers: { authorization: `Bearer ${token}`, apikey: storage.anonKey },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new AskError(404, "the upload was not found");
  if (Number(res.headers.get("content-length") ?? 0) > BYTES_MAX) throw new AskError(413, "that file is over 10 MB");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > BYTES_MAX) throw new AskError(413, "that file is over 10 MB");
  let text: string;
  try {
    text = await extractText(req.name, bytes);
  } catch {
    throw new AskError(422, "could not read text from that file");
  }
  if (!text) throw new AskError(422, "that file has no text to read");
  const [row] = await sql`
    insert into public.documents (office_id, client_id, name, path, uploaded_by, chars, text)
    values (${office}, ${req.clientId}, ${clip(req.name, 200)}, ${req.path}, ${personId}, ${text.length}, ${text})
    on conflict (path) do update set name = excluded.name, client_id = excluded.client_id, chars = excluded.chars, text = excluded.text
    returning id`;
  await syncBrain(sql, office).catch(() => undefined); // it is saved; the brain catches up with the next change
  return { id: row.id as string, chars: text.length };
}
