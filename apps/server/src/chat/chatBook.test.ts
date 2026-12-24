import { describe, expect, it } from "vitest";
import { CHAT_KEEP, dmChannel } from "@office/shared";
import { ChatBook } from "./chatBook.js";

describe("ChatBook", () => {
  it("keeps a channel's history in order and trims it", () => {
    const book = new ChatBook();
    for (let i = 0; i < CHAT_KEEP + 5; i += 1) book.post("office", "u_a", "A", `m${i}`, i);
    const history = book.history("office", "u_b")!;
    expect(history).toHaveLength(CHAT_KEEP);
    expect(history[0].text).toBe("m5");
  });

  it("keeps DMs to their two people", () => {
    const book = new ChatBook();
    const dm = dmChannel("u_a", "u_b");
    expect(book.post(dm, "u_c", "C", "hi")).toBeNull();
    expect(book.post(dm, "u_a", "A", "hi")?.text).toBe("hi");
    expect(book.history(dm, "u_c")).toBeNull();
    expect(book.history(dm, "u_b")).toHaveLength(1);
    expect(book.dmsOf("u_b")).toEqual([dm]);
    expect(book.dmsOf("u_c")).toEqual([]);
  });

  it("refuses unknown channels", () => {
    expect(new ChatBook().post("general", "u_a", "A", "hi")).toBeNull();
  });
});
