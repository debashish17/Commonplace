import mammoth from "mammoth";
import { extractText as pdfText, getDocumentProxy } from "unpdf";

/**
 * Text out of an uploaded document (M8): PDF (unpdf), Word .docx (mammoth), plain text and
 * Markdown. Anything else is refused. The text is capped; the file itself stays in storage.
 */
export const TEXT_MAX = 200_000;
export type DocKind = "pdf" | "docx" | "text";

export function kindOf(name: string): DocKind | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (ext === "txt" || ext === "md" || ext === "markdown") return "text";
  return null;
}

export async function extractText(name: string, bytes: Uint8Array): Promise<string> {
  const kind = kindOf(name);
  let text: string;
  if (kind === "pdf") {
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const out = await pdfText(pdf, { mergePages: false });
    text = (Array.isArray(out.text) ? out.text : [out.text]).join("\n\n");
  } else if (kind === "docx") {
    text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
  } else if (kind === "text") {
    text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } else {
    throw new Error("unsupported file type");
  }
  return text.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, TEXT_MAX);
}

/** Paragraph chunks of at most `max` characters, for brain lines and search. */
export function chunks(text: string, max = 500, limit = 40): string[] {
  const out: string[] = [];
  let cur = "";
  for (const para of text.split(/\n{2,}|\n(?=[-•*] )/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean)) {
    for (let piece = para; piece; ) {
      const room = max - (cur ? cur.length + 1 : 0);
      if (piece.length <= room) { cur = cur ? `${cur} ${piece}` : piece; piece = ""; continue; }
      if (cur) { out.push(cur); cur = ""; continue; }
      const cut = piece.lastIndexOf(" ", max) > max / 2 ? piece.lastIndexOf(" ", max) : max;
      out.push(piece.slice(0, cut).trim());
      piece = piece.slice(cut).trim();
    }
    if (out.length >= limit) break;
  }
  if (cur && out.length < limit) out.push(cur);
  return out.slice(0, limit);
}
