import { describe, expect, it } from "vitest";
import { HIDDEN_CHARS, SLUG_ID, execPattern } from "../src/index";

describe("ids and exec patterns", () => {
  it("a slug id is lower-case letters, digits and -", () => {
    expect(SLUG_ID.test("on-this-day")).toBe(true);
    expect(SLUG_ID.test("On")).toBe(false);
    expect(SLUG_ID.test("-x")).toBe(false);
    expect(SLUG_ID.test("../x")).toBe(false);
  });

  it("an exec pattern's * is only the last token, the command is a bare name and no secret goes into args", () => {
    const why = (p: unknown) => execPattern.safeParse(p).error?.message ?? "";
    expect(why({ cmd: "gh", args: ["api", "*"] })).toBe("");
    expect(why({ cmd: "gh", args: ["*", "api"] })).toMatch(/last/);
    expect(why({ cmd: "/bin/sh", args: [] })).not.toBe("");
    expect(why({ cmd: "gh", args: ["{{secret:jira}}"] })).toMatch(/Secrets/);
  });
});

describe("HIDDEN_CHARS (B12)", () => {
  const bad = ["\u0007", "\n", "\t", "\r", "\u0000", "\u007f", "\u0085", "\u009b", "\u200b", "\u200c", "\u200d", "\ufeff", "\u200e", "\u200f", "\u202a", "\u202e", "\u2066", "\u2069", "\u061c", "\u2028", "\u2029",
    // Soft hyphen, CGJ, Mongolian FVS, word joiner and invisible operators, variation selectors, interlinear marks, tags.
    "\u00ad", "\u034f", "\u180b", "\u180e", "\u180f", "\u2060", "\u2062", "\u2064", "\ufe00", "\ufe0f", "\ufff9", "\ufffb", "\u{e0001}", "\u{e0041}", "\u{e007f}", "\u{e0100}", "\u{e01ef}"];

  it("names controls, bidi overrides, zero-width characters, line separators, selectors and tags", () => {
    for (const x of bad) expect(HIDDEN_CHARS.test(`On${x}call`), JSON.stringify(x)).toBe(true);
  });

  it("leaves ordinary non-Latin text and emoji alone", () => {
    expect(HIDDEN_CHARS.test("مناوبة 🚨 当番")).toBe(false);
  });
});
