import { describe, expect, it } from "vitest";
import { chunks, extractText, kindOf } from "./extract.js";

describe("document text", () => {
  it("knows the file types it reads", () => {
    expect(kindOf("Brief.PDF")).toBe("pdf");
    expect(kindOf("notes.docx")).toBe("docx");
    expect(kindOf("a.md")).toBe("text");
    expect(kindOf("sheet.xlsx")).toBeNull();
  });

  it("reads text files and refuses unknown ones", async () => {
    expect(await extractText("a.txt", new TextEncoder().encode("Hello\r\n\r\n\r\nAcme   world"))).toBe("Hello\n\nAcme world");
    await expect(extractText("a.exe", new Uint8Array([1]))).rejects.toThrow(/unsupported/);
  });

  it("splits text into paragraph chunks under the limit", () => {
    const text = ["Intro paragraph.", "x".repeat(30) + " " + "y".repeat(700), "Last one."].join("\n\n");
    const out = chunks(text, 120);
    expect(out.every((c) => c.length <= 120)).toBe(true);
    expect(out[0]).toContain("Intro paragraph.");
    expect(out.join(" ")).toContain("Last one.");
  });
});

/** A one-page PDF with one line of text, built with exact byte offsets. */
function tinyPdf(line: string): Uint8Array {
  const stream = `BT /F1 18 Tf 72 720 Td (${line}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

describe("PDF text", () => {
  it("reads the text of a PDF", async () => {
    expect(await extractText("brief.pdf", tinyPdf("Acme wants the launch plan by Friday"))).toContain("Acme wants the launch plan by Friday");
  });
});
