import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { explainPrompt, loadEvents } from "../mods/on-this-day/src/events";
import mod from "../mods/on-this-day/src/main";
import { schema } from "../mods/on-this-day/schema";

// The demo's on-this-day mod, its main part: the cases of the plugin's test, on the same hand-made fixture. Nothing
// here reaches the network: the mod runs on its fixture, or on a fetch the test gives it.

const DIR = path.resolve(import.meta.dirname, "../mods/on-this-day");
const FIXTURE = JSON.parse(readFileSync(path.join(DIR, "fixtures/events-001.json"), "utf8")) as { response: { text: string } };

/** Local noon on that day: the mod asks for the person's local date. */
const day = (year: number, month = 10, date = 27) => new Date(year, month - 1, date, 12);
const answer = (body: unknown, status = 200) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const fromFixture = () => answer(FIXTURE.response.text);
const raw = (year: unknown, text: unknown, page?: string) => ({ year, text, pages: page ? [{ content_urls: { desktop: { page } } }] : [] });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the events logic on the fixture", () => {
  it("keeps 25 records with the default count and says the round anniversary of 1901 in 2026", async () => {
    const today = await loadEvents({ fetch: fromFixture(), now: day(2026), count: schema.parse({}).count });
    expect(today.rows).toHaveLength(25);
    expect(today.line).toBe("125-year anniversary today");
    expect(today.rows.filter((e) => e.round)).toEqual([expect.objectContaining({ year: 1901 })]);
  });

  it("finds exactly one round event in every year from 2026 to 2050, on any date", async () => {
    for (let year = 2026; year <= 2050; year++) {
      const today = await loadEvents({ fetch: fromFixture(), now: day(year, 1 + (year % 12), 1 + (year % 28)), count: 25 });
      const round = 1901 + ((year - 1901) % 25);
      expect(today.rows.filter((e) => e.round).map((e) => e.year), String(year)).toEqual([round]);
      expect(today.line).toBe(`${year - round}-year anniversary today`);
    }
  });

  it("says how many events there are when none is round, among the ones kept", async () => {
    const fetch = answer({ selected: [raw(2025, "a"), raw(2024, "b"), raw(2001, "c"), raw(2026, "this year isn't one")] });
    expect((await loadEvents({ fetch, now: day(2026), count: 2 })).line).toBe("2 events today");
    const all = await loadEvents({ fetch, now: day(2026), count: 25 });
    expect(all.line).toBe("25-year anniversary today");
    expect(all.rows.map((e) => e.year)).toEqual([2025, 2024, 2001, 2026]);
  });

  it("asks Wikimedia's feed for the local date, with its user agent and no redirect elsewhere", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{"selected":[]}'));
    await loadEvents({ fetch, now: day(2026, 3, 7), count: 25 });
    expect(fetch).toHaveBeenCalledWith("https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/selected/03/07", expect.objectContaining({ headers: { "Api-User-Agent": "HumanHarness-demo/0.1" }, redirect: "error" }));
    expect(fetch.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps Wikipedia pages only, cuts a long text and drops a record with no year or text", async () => {
    const fetch = answer({
      selected: [
        raw(1900, "x".repeat(2100), "https://en.wikipedia.org/wiki/A"),
        raw(1901, "b", "http://en.wikipedia.org/wiki/B"),
        raw(1902, "c", "https://wikipedia.org.example.com/C"),
        raw(1903, "d", "not a url"),
        raw("1904", "e"),
        raw(1905.5, "f"),
        raw(1906, "  "),
        raw(1907, 7),
        null,
      ],
    });
    const { rows } = await loadEvents({ fetch, now: day(2026), count: 25 });
    expect(rows.map((e) => [e.year, e.page])).toEqual([[1900, "https://en.wikipedia.org/wiki/A"], [1901, undefined], [1902, undefined], [1903, undefined]]);
    expect(rows[0].text).toHaveLength(2000);
    expect(rows.map((e) => e.id)).toEqual(["1900-0", "1901-1", "1902-2", "1903-3"]);
  });

  it("fails on an error status, and takes a body with no list as no events", async () => {
    await expect(loadEvents({ fetch: answer("down", 503), now: day(2026), count: 25 })).rejects.toThrow("api.wikimedia.org answered 503");
    expect(await loadEvents({ fetch: answer({}), now: day(2026), count: 25 })).toEqual({ rows: [], line: "0 events today" });
  });

  it("builds the plugin's exact prompt, filled in one pass and with nothing hidden in it", () => {
    expect(explainPrompt(1901, "Something {{year}} happened.")).toBe(
      "Explain this event from 1901 for someone curious, in a few short paragraphs: Something {{year}} happened. Say when you're unsure. Only explain: change nothing outside the app without asking.",
    );
    expect(explainPrompt(1901, "a\u202eb\u200bc\u0007d\ne")).toContain("paragraphs: abcd\ne Say");
    expect(explainPrompt(1901, "y".repeat(500))).toContain(`: ${"y".repeat(200)} Say`);
  });
});

describe("the count setting", () => {
  it("is 25 with no config at all, and goes from 5 to 50", () => {
    expect(schema.parse({})).toEqual({ count: 25 });
    expect(schema.safeParse({ count: 5 }).success).toBe(true);
    expect(schema.safeParse({ count: 50 }).success).toBe(true);
    for (const count of [4, 51, 7.5, "9"]) expect(schema.safeParse({ count }).success, String(count)).toBe(false);
  });
});

type Answer = { rows: { year: number; round?: boolean }[]; line: string; error: string | null };

/** A `MainCtx` of the mod's own: what it registers, its storage and the tasks it asks for. */
function fakeCtx(o: { fixtures?: boolean; count?: number } = {}) {
  const store = new Map<string, unknown>();
  const channels = new Map<string, (payload?: unknown) => unknown>();
  const daily: ((d: { day: string }) => unknown)[] = [];
  const start = vi.fn(async (_task: { title: string; prompt: string; tier?: string }) => {});
  const ctx = {
    id: "on-this-day",
    config: schema.parse(o.count ? { count: o.count } : {}),
    fixtures: o.fixtures ?? true,
    on: { daily: (fn: (d: { day: string }) => unknown) => (daily.push(fn), () => {}) },
    ipc: (name: string, fn: (payload?: unknown) => unknown) => (channels.set(name, fn), () => {}),
    storage: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, structuredClone(v)) },
    tasks: { running: async () => null, start } as { running(): Promise<null>; start?: typeof start },
    log: () => {},
  };
  void mod.main!(ctx as never);
  const call = <T = Answer>(name: string, payload?: unknown) => Promise.resolve(channels.get(name)!(payload)) as Promise<T>;
  return { ctx, store, daily, start, call };
}

describe("the mod's main", () => {
  const at = (date: Date) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(date);
  };

  it("answers `events` from its fixture with fixtures on, with no request at all", async () => {
    const network = vi.fn(async () => {
      throw new Error("no network in tests");
    });
    vi.stubGlobal("fetch", network);
    at(day(2026));
    const today = await fakeCtx().call("events");
    expect(today.rows).toHaveLength(25);
    expect(today).toMatchObject({ line: "125-year anniversary today", error: null });
    expect(network).not.toHaveBeenCalled();
  });

  it("keeps as many events as its count says", async () => {
    at(day(2026));
    expect((await fakeCtx({ count: 5 }).call("events")).rows).toHaveLength(5);
  });

  it("starts a refresh each day without waiting for it, and keeps it in its storage", async () => {
    let finish!: () => void;
    const network = vi.fn(() => new Promise<Response>((resolve) => (finish = () => resolve(new Response(FIXTURE.response.text)))));
    vi.stubGlobal("fetch", network);
    at(day(2026));
    const { daily, store, call } = fakeCtx({ fixtures: false });
    expect(daily).toHaveLength(1);
    // The hook is guarded (5 s, three strikes): it returns at once, with the request still open.
    expect(daily[0]({ day: "2026-10-27" })).toBeUndefined();
    await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(1));
    expect(store.size).toBe(0);
    // A panel that asks meanwhile gets the same request.
    const asked = call("events");
    await new Promise((resolve) => setTimeout(resolve, 0));
    finish();
    expect((await asked).rows).toHaveLength(25);
    expect(network).toHaveBeenCalledTimes(1);
    expect([...store.values()]).toEqual([expect.objectContaining({ day: "2026-10-27", line: "125-year anniversary today" })]);
  });

  it("serves the stored day, and refreshes when the day or the count changed", async () => {
    const network = vi.fn(fromFixture());
    vi.stubGlobal("fetch", network);
    at(day(2026));
    const first = fakeCtx({ fixtures: false });
    await first.call("events");
    await first.call("events");
    expect(network).toHaveBeenCalledTimes(1);
    vi.setSystemTime(day(2027));
    expect((await first.call("events")).line).toBe("125-year anniversary today");
    expect(network).toHaveBeenCalledTimes(2);
    // Another count over the same storage.
    const second = fakeCtx({ fixtures: false, count: 5 });
    second.store.set("today", first.store.get("today"));
    expect((await second.call("events")).rows).toHaveLength(5);
    expect(network).toHaveBeenCalledTimes(3);
  });

  it("refreshes on demand", async () => {
    const network = vi.fn(fromFixture());
    vi.stubGlobal("fetch", network);
    at(day(2026));
    const { call } = fakeCtx({ fixtures: false });
    await call("events");
    expect((await call("refresh")).rows).toHaveLength(25);
    expect(network).toHaveBeenCalledTimes(2);
  });

  it("returns a failed request as an error, never a throw: a throw would be a strike against the mod", async () => {
    at(day(2026));
    vi.stubGlobal("fetch", answer("down", 503));
    const { call, daily } = fakeCtx({ fixtures: false });
    daily[0]({ day: "2026-10-27" });
    expect(await call("events")).toEqual({ rows: [], line: "", error: "api.wikimedia.org answered 503" });
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    expect((await call("refresh")).error).toBe("api.wikimedia.org couldn't be reached.");
  });

  it("keeps today's list when a refresh fails, and never shows another day's as today's", async () => {
    at(day(2026));
    vi.stubGlobal("fetch", fromFixture());
    const { call } = fakeCtx({ fixtures: false });
    await call("events");
    vi.stubGlobal("fetch", answer("down", 500));
    const same = await call("refresh");
    expect(same.rows).toHaveLength(25);
    expect(same.error).toBe("api.wikimedia.org answered 500");
    vi.setSystemTime(day(2026, 10, 28));
    expect(await call("events")).toEqual({ rows: [], line: "", error: "api.wikimedia.org answered 500" });
  });

  it("gives up on a request before the app's 5 s limit on a mod's call", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    vi.stubGlobal("fetch", fromFixture());
    await fakeCtx({ fixtures: false }).call("events");
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(timeout.mock.calls[0][0]).toBeLessThan(5_000);
  });

  it("starts the Explain task on the click, as a light task with the exact prompt", async () => {
    const { call, start } = fakeCtx();
    expect(await call("explain", { year: 1901, text: "Sample event." })).toEqual({ error: null });
    expect(start).toHaveBeenCalledWith({
      title: "On this day · Explain this event",
      prompt: "Explain this event from 1901 for someone curious, in a few short paragraphs: Sample event. Say when you're unsure. Only explain: change nothing outside the app without asking.",
      tier: "light",
    });
  });

  it("answers a refused or malformed Explain with an error, never a throw", async () => {
    const { call, start, ctx } = fakeCtx();
    for (const payload of [undefined, null, {}, { year: "1901", text: "a" }, { year: 1901.5, text: "a" }, { year: 1901, text: "  " }])
      expect(await call("explain", payload), JSON.stringify(payload)).toEqual({ error: "The question couldn't be prepared." });
    expect(start).not.toHaveBeenCalled();
    start.mockRejectedValueOnce(new Error("The app is closing"));
    expect(await call("explain", { year: 1901, text: "a" })).toEqual({ error: "The app is closing" });
    delete ctx.tasks.start;
    expect(await call("explain", { year: 1901, text: "a" })).toEqual({ error: "The question couldn't be prepared." });
  });
});
