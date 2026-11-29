import { Buffer } from "node:buffer";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { fixtureSecrets, hiddenReader, stripExchange } from "../src/tool-keys";
import { memoryStream } from "./helpers";

/** A made-up value with the characters that change under encoding. */
const KEY = "tok-123+/=";
/** The forms of it a fixture must not hold. */
const FORMS = [
  KEY,
  encodeURIComponent(KEY),
  encodeURIComponent(KEY).toLowerCase(),
  new URLSearchParams({ k: KEY }).toString().slice(2),
  Buffer.from(KEY).toString("base64"),
  Buffer.from(KEY).toString("base64").replace(/=+$/, ""),
  Buffer.from(KEY).toString("base64url"),
  KEY.replace(/\//g, "\\/"),
  Buffer.from(`me:${KEY}`).toString("base64"),
];

const exchange = (text: string, url = "https://a.example.com/x") => ({ kind: "fetch" as const, request: { method: "GET", url }, response: { status: 200, headers: {}, text } });
const keys = new Map([["jira", KEY]]);

describe("stripExchange", () => {
  it("leaves an exchange with no key as it is", () => {
    const e = exchange("hi");
    expect(stripExchange(e, new Map([["k", KEY]]))).toEqual({ exchange: e, leaked: false });
  });

  it("strips URL-encoded, base64, JSON-escaped and Basic-auth forms", () => {
    const text = JSON.stringify({
      plain: KEY,
      url: encodeURIComponent(KEY),
      lower: encodeURIComponent(KEY).toLowerCase(),
      form: new URLSearchParams({ k: KEY }).toString(),
      b64: Buffer.from(KEY).toString("base64"),
      b64url: Buffer.from(KEY).toString("base64url"),
      u: [...KEY].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`).join(""),
      basic: `Basic ${Buffer.from(`me:${KEY}`).toString("base64")}`,
    })
      .replaceAll("\\\\u", "\\u")
      .replace(/\//g, "\\/");
    const r = stripExchange(exchange(text), keys);
    expect(r.leaked).toBe(false);
    const out = JSON.stringify(r.exchange);
    for (const form of FORMS) expect(out).not.toContain(form);
    expect(out).toContain("Basic {{secret:jira}}");
  });

  it("says leaked for a key base64-encoded at an odd offset, in the reply or the URL", () => {
    expect(stripExchange(exchange(`{"blob":"${Buffer.from(`xy${KEY}`).toString("base64")}"}`), keys).leaked).toBe(true);
    expect(stripExchange(exchange("hi", `https://a.example.com/x?b=${Buffer.from(`xy${KEY}`).toString("base64url")}`), keys).leaked).toBe(true);
  });

  it("throws for an exchange that no longer parses once stripped, so nothing gets written", () => {
    // A key that is also the exchange's own field name: stripping renames the field, so the fixture no longer parses.
    expect(() => stripExchange(exchange("hi"), new Map([["k", "status"]]))).toThrow();
  });
});

describe("hiddenReader", () => {
  it("reads a line in raw mode and echoes nothing but the question and a newline", async () => {
    const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: vi.fn() });
    const out = memoryStream();
    const p = hiddenReader(input, out.stream)("Key: ");
    input.write("tok-1x\u007f23");
    input.write("+/=\r");
    await expect(p).resolves.toBe("tok-123+/=");
    expect(out.text()).toBe("Key: \n");
    expect(input.setRawMode.mock.calls).toEqual([[true], [false]]);
  });

  it("Ctrl-C cancels", async () => {
    const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: vi.fn() });
    const p = hiddenReader(input, memoryStream().stream)("Key: ");
    input.write("ab\u0003");
    await expect(p).rejects.toThrow("Cancelled.");
  });
});

describe("fixtureSecrets", () => {
  it("answers each id with fixture-<id>", async () => {
    await expect(fixtureSecrets(["jira", "gh"])).resolves.toEqual({ jira: "fixture-jira", gh: "fixture-gh" });
  });
});
