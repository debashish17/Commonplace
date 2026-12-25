import { describe, expect, it } from "vitest";
import { plainWords, wordErrors } from "./wordErrors.js";

describe("counting misheard words", () => {
  it("counts the wrong, the lost and the added", () => {
    expect(wordErrors("Move the go-live to the 9th of April", "move the girl live to the night of April")).toEqual({ wrong: 2, words: 9 });
    expect(wordErrors("I can take it, thanks.", "I can")).toEqual({ wrong: 3, words: 5 });
    expect(wordErrors("Will do.", "well will do it")).toEqual({ wrong: 2, words: 2 });
    expect(wordErrors("Good.", "")).toEqual({ wrong: 1, words: 1 });
  });

  it("does not mind how the same words are written", () => {
    expect(plainWords("Okay, by the twenty-second of Feb.")).toEqual(["ok", "by", "the", "22", "of", "february"]);
    expect(plainWords("the 22nd")).toEqual(plainWords("the twenty second"));
    expect(plainWords("the 20 2 tests")).toEqual(["the", "20", "2", "tests"]);
    expect(wordErrors("I\u2019ll tell them we can't, and won't.", "I will tell them we cannot and will not").wrong).toBe(0);
    expect(wordErrors("Delta's tracking API", "deltas tracking api").wrong).toBe(0);
  });
});
