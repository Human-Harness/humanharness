import { describe, expect, it, vi } from "vitest";
import { Broker, type BrokerGrant, CORE_CALLS, type CoreBrokerDeps } from "../../src/main/broker/broker";

const grant: BrokerGrant = {
  hosts: ["api.example.com"],
  secrets: ["jira"],
  exec: [{ cmd: "gh", args: ["pr", "checks", "*"] }],
  collection: (name, write) => name === "tickets" && !write,
  refusals: {
    collection: "The collection is not declared in uses.data",
    secret: (id) => `The key "${id}" is not declared in uses.secrets`,
    exec: (line) => `${line} is not declared in uses.exec`,
  },
};
const SECRET = "tok-SECRET-1234";

function core(over: Partial<CoreBrokerDeps> = {}) {
  const seen = { fetches: [] as { url: string; init: RequestInit }[], data: [] as unknown[], logs: [] as unknown[], secretIds: [] as string[][], exec: [] as unknown[] };
  const deps: CoreBrokerDeps = {
    grant,
    calls: ["fetch", "exec", "data.get", "data.query", "data.put", "log"],
    data: { run: async (op) => (seen.data.push(op), null) },
    secrets: async (ids) => (seen.secretIds.push(ids), { jira: SECRET }),
    log: async (level, message) => void seen.logs.push([level, message]),
    fetch: (async (url: string, init: RequestInit) => (seen.fetches.push({ url, init }), new Response("ok"))) as unknown as typeof fetch,
    exec: {
      resolve: async () => "/bin/gh",
      run: async (file, args, o) => (seen.exec.push({ file, args, cwd: o.cwd, env: o.env }), { code: 0, stdout: "out", stderr: "" }),
      cwd: async () => "/c",
      env: async () => ({ PATH: "/bin" }),
    },
    ended: "This call has ended",
  };
  const b = new Broker({ ...deps, ...over } as CoreBrokerDeps);
  return { b, seen };
}

describe("Broker (tools spec §4.2: the core service)", () => {
  it("CORE_CALLS is the generic surface: fetch, exec, data.*, log", () => {
    expect([...CORE_CALLS].sort()).toEqual(["data.delete", "data.get", "data.patch", "data.put", "data.query", "data.replaceAll", "exec", "fetch", "log"]);
  });
  it("a call outside the caller's `calls` is refused as unknown, even when it is a core call", async () => {
    const { b } = core();
    const run = b.startRun("t");
    expect(await b.call(run.id, "data.delete", ["tickets"])).toMatchObject({ ok: false, refused: expect.stringMatching(/unknown/i) });
  });
  it("a dead run answers the owner's ended text", async () => {
    const { b } = core();
    expect(await b.call("nope", "log", ["info", "x"])).toEqual({ ok: false, refused: "This call has ended" });
  });
  it("an ended run's id dies and its signal aborts", async () => {
    const { b } = core();
    const run = b.startRun("t");
    expect(b.endRun(run.id)).toEqual({ writes: 0 });
    expect(run.signal.aborted).toBe(true);
    expect(await b.call(run.id, "log", ["info", "x"])).toEqual({ ok: false, refused: "This call has ended" });
  });
  it("fetch: only granted hosts; only granted secrets, named by the grant's refusal", async () => {
    const { b, seen } = core();
    const run = b.startRun("t");
    expect(await b.call(run.id, "fetch", ["https://evil.example.org/x"])).toMatchObject({ ok: false });
    expect(await b.call(run.id, "fetch", ["https://api.example.com/x", { headers: { a: "{{secret:other}}" } }])).toEqual({
      ok: false,
      refused: 'The key "other" is not declared in uses.secrets',
    });
    expect(seen.secretIds).toEqual([]);
    expect(await b.call(run.id, "fetch", ["https://api.example.com/x", { headers: { a: "{{secret:jira}}" } }])).toMatchObject({ ok: true });
    expect(seen.secretIds).toEqual([["jira"]]);
    expect(seen.fetches).toHaveLength(1);
  });
  it("exec: only granted patterns, refused with the grant's text", async () => {
    const { b, seen } = core();
    const run = b.startRun("t");
    expect(await b.call(run.id, "exec", ["gh", ["repo", "delete", "x"]])).toEqual({ ok: false, refused: "gh repo delete x is not declared in uses.exec" });
    expect(seen.exec).toEqual([]);
    expect(await b.call(run.id, "exec", ["gh", ["pr", "checks", "12"]])).toEqual({ ok: true, value: { code: 0, stdout: "out", stderr: "" } });
    // B7: the resolved path, with the owner's env and folder.
    expect(seen.exec).toEqual([{ file: "/bin/gh", args: ["pr", "checks", "12"], cwd: "/c", env: { PATH: "/bin" } }]);
  });
  it("data: the grant decides each collection and whether it may be written", async () => {
    const { b, seen } = core();
    const run = b.startRun("t");
    expect(await b.call(run.id, "data.get", ["tickets"])).toEqual({ ok: true, value: null });
    expect(await b.call(run.id, "data.put", ["tickets", { key: "a" }])).toMatchObject({ ok: false, refused: expect.stringContaining("uses.data") });
    expect(await b.call(run.id, "data.get", ["other"])).toMatchObject({ ok: false });
    expect(seen.data).toHaveLength(1);
  });
  it("data: a read-only grant refuses every write call", async () => {
    const { b, seen } = core({ calls: ["data.patch", "data.delete", "data.replaceAll"] });
    const run = b.startRun("t");
    const refused = (name: string) => ({ ok: false, refused: `The collection is not declared in uses.data (${name})` });
    expect(await b.call(run.id, "data.patch", ["tickets", "a", { x: 1 }])).toEqual(refused("data.patch"));
    expect(await b.call(run.id, "data.delete", ["tickets", "a"])).toEqual(refused("data.delete"));
    expect(await b.call(run.id, "data.replaceAll", ["tickets", [{ key: "a" }]])).toEqual(refused("data.replaceAll"));
    expect(seen.data).toEqual([]);
    expect(b.endRun(run.id)).toEqual({ writes: 0 });
  });
  it("extra handlers from the owner join the surface under their names", async () => {
    const { b } = core({ calls: ["log", "settings.get"], extra: new Map([["settings.get", { max: 0, fn: async () => ({ ok: true as const, value: { a: 1 } }) }]]) });
    const run = b.startRun("t");
    expect(await b.call(run.id, "settings.get", [])).toEqual({ ok: true, value: { a: 1 } });
  });
  it("an extra can't take a core call's name", () => {
    for (const name of CORE_CALLS) {
      expect(() => core({ calls: [name], extra: new Map([[name, { max: 2, fn: async () => ({ ok: true as const, value: null }) }]]) })).toThrow(name);
    }
  });
  it("refusals.host names the owner's declaration for an undeclared https host; without it the fetch's own text stays", async () => {
    const own = core({ grant: { ...grant, refusals: { ...grant.refusals, host: (h) => `${h} is not declared in uses.hosts` } } });
    expect(await own.b.call(own.b.startRun("t").id, "fetch", ["https://evil.example.org/x"])).toEqual({ ok: false, refused: "evil.example.org is not declared in uses.hosts" });
    const plain = core();
    expect(await plain.b.call(plain.b.startRun("t").id, "fetch", ["https://evil.example.org/x"])).toEqual({ ok: false, refused: "evil.example.org is not declared in permissions.hosts" });
    expect([...own.seen.fetches, ...plain.seen.fetches]).toEqual([]);
  });
  it("data.run gets the call's run, so an owner can bind the data to it", async () => {
    const keys: string[] = [];
    const { b } = core({ data: { run: async (_op, run) => (keys.push(run.key), null) } });
    await b.call(b.startRun("call-1").id, "data.get", ["tickets"]);
    expect(keys).toEqual(["call-1"]);
  });
  it("transport(key) replaces fetch and the runner after every check (fixture mode)", async () => {
    let fixtureCalls = 0;
    const fx = (async () => ((fixtureCalls += 1), new Response("fixture"))) as unknown as typeof fetch;
    const keys: string[] = [];
    const { b, seen } = core({ transport: (key) => (keys.push(key), { fetch: fx, run: async () => ({ code: 0, stdout: "fx", stderr: "" }) }) });
    const run = b.startRun("t");
    const r = await b.call(run.id, "fetch", ["https://api.example.com/x"]);
    expect(r).toMatchObject({ ok: true, value: { text: "fixture" } });
    expect(seen.fetches).toEqual([]);
    expect(keys).toEqual(["t"]);
    expect(await b.call(run.id, "fetch", ["https://evil.example.org/x"])).toMatchObject({ ok: false });
    expect(fixtureCalls).toBe(1);
  });
});

/** Checks of the core broker that only the deleted plugin broker's tests held: they stay on the surviving core. */
describe("Broker: limits and shapes (tools spec §4.2, B6, B11)", () => {
  it("a malformed or unknown call is refused and logged with its name and reason, never its arguments", async () => {
    const { b, seen } = core();
    const run = b.startRun("k");
    const bad: [unknown, unknown][] = [
      ["constructor", []], ["__proto__", []], ["toString", []], [7, []],
      ["data.query", "tickets"], ["data.query", { length: 0 }], ["data.query", ["tickets", { evil: "s3cr3t" }]],
      ["data.put", ["tickets", [1]]], ["data.put", ["tickets", JSON.parse('{"key":"s3cr3t","__proto__":{"admin":true}}')]],
      ["exec", [["gh"], []]], ["log", ["debug", "s3cr3t"]],
    ];
    for (const [name, args] of bad) expect(await b.call(run.id, name, args), String(name)).toMatchObject({ ok: false });
    expect(seen.data).toEqual([]);
    expect(seen.logs.length).toBe(bad.length);
    expect(JSON.stringify(seen.logs)).not.toContain("s3cr3t");
  });

  it("one text budget per call: shared references count their text each time, and keys count as text (B11)", async () => {
    const { b, seen } = core({ calls: ["data.put", "data.replaceAll"], grant: { ...grant, collection: (name) => name === "tickets" } });
    const run = b.startRun("k");
    const tooLarge = { ok: false, refused: expect.stringMatching(/too large/) };
    const text = { key: "x", s: "a".repeat(1024 * 1024) };
    expect(await b.call(run.id, "data.replaceAll", ["tickets", Array(600).fill(text)])).toMatchObject(tooLarge);
    expect(await b.call(run.id, "data.put", ["tickets", { key: "x", r: Array(600).fill(text) }])).toMatchObject(tooLarge);
    expect(await b.call(run.id, "data.put", ["tickets", { key: "x", ["k".repeat(11 * 1024 * 1024)]: 1 }])).toMatchObject(tooLarge);
    // A cycle ends at the budget too.
    const cyclic: Record<string, unknown> = { key: "x" };
    cyclic.self = cyclic;
    expect(await b.call(run.id, "data.put", ["tickets", cyclic])).toMatchObject({ ok: false });
    expect(seen.data).toEqual([]);
    // A few shared records stay well inside the budget.
    expect(await b.call(run.id, "data.replaceAll", ["tickets", Array(5).fill({ key: "x" })])).toMatchObject({ ok: true });
  });

  it("a query's limit is clamped to 1..1000, whole, and must be finite", async () => {
    const { b, seen } = core();
    const run = b.startRun("k");
    for (const limit of [0, -5, 1e9, 2.7]) expect(await b.call(run.id, "data.query", ["tickets", { limit }])).toMatchObject({ ok: true });
    expect(seen.data.map((op) => (op as { query: { limit: number } }).query.limit)).toEqual([1, 1, 1000, 2]);
    for (const limit of [Infinity, NaN, -Infinity]) expect(await b.call(run.id, "data.query", ["tickets", { limit }])).toMatchObject({ ok: false });
    expect(seen.data).toHaveLength(4);
  });

  it("every data call reaches the store in its own shape, and only writes are counted", async () => {
    const { b, seen } = core({
      calls: ["data.get", "data.query", "data.put", "data.patch", "data.delete", "data.replaceAll"],
      grant: { ...grant, collection: (name) => name === "tickets" },
    });
    const run = b.startRun("k");
    for (const [name, args] of [
      ["data.get", ["tickets", "x"]],
      ["data.get", ["tickets"]],
      ["data.query", ["tickets", { where: { key: { in: ["a"] } }, fields: ["key"], limit: 5 }]],
      ["data.query", ["tickets"]],
      ["data.patch", ["tickets", "x", { key: "x" }]],
      ["data.patch", ["tickets", undefined, { key: "x" }]],
      ["data.delete", ["tickets", 3]],
      ["data.replaceAll", ["tickets", [{ key: "a" }, { key: "b" }]]],
    ] as [string, unknown[]][]) {
      expect(await b.call(run.id, name, args), name).toMatchObject({ ok: true });
    }
    expect(seen.data).toEqual([
      { op: "get", collection: "tickets", key: "x" },
      { op: "get", collection: "tickets" },
      { op: "query", collection: "tickets", query: { where: { key: { in: ["a"] } }, fields: ["key"], limit: 5 } },
      { op: "query", collection: "tickets", query: {} },
      { op: "patch", collection: "tickets", key: "x", patch: { key: "x" } },
      { op: "patch", collection: "tickets", patch: { key: "x" } },
      { op: "delete", collection: "tickets", key: 3 },
      { op: "replaceAll", collection: "tickets", records: [{ key: "a" }, { key: "b" }] },
    ]);
    expect(b.endRun(run.id)).toEqual({ writes: 4 });
  });

  it("B6: only the asked keys are used, whatever else the store gives back, and an echoed key is redacted", async () => {
    const sent: Headers[] = [];
    const { b } = core({
      grant: { ...grant, secrets: ["jira", "other"] },
      secrets: async () => ({ jira: SECRET, other: "tok-OTHER-9999" }),
      fetch: (async (_url: string, init: RequestInit) => {
        sent.push(new Headers(init.headers));
        return new Response(`ok ${new Headers(init.headers).get("a")} tok-OTHER-9999`);
      }) as unknown as typeof fetch,
    });
    // The extra value was never asked for: it is not treated as a key of this request.
    expect(await b.call(b.startRun("k").id, "fetch", ["https://api.example.com/x", { headers: { a: "{{secret:jira}}" } }])).toMatchObject({
      ok: true,
      value: { status: 200, text: "ok [redacted] tok-OTHER-9999" },
    });
    expect(sent[0]!.get("a")).toBe(SECRET);
    // A reference in the body is checked like one in a header, before the store is read.
    const other = core();
    expect(await other.b.call(other.b.startRun("k").id, "fetch", ["https://api.example.com/x", { method: "POST", body: "{{secret:other}}" }])).toMatchObject({ ok: false });
    expect(other.seen.secretIds).toEqual([]);
    expect(other.seen.fetches).toEqual([]);
  });

  it("at most 4 fetches at once; ending the run aborts them", async () => {
    let started = 0;
    const hung = ((_u: string, init: RequestInit) => {
      started += 1;
      return new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))));
    }) as unknown as typeof fetch;
    const { b } = core({ fetch: hung });
    const run = b.startRun("k");
    const calls = Array.from({ length: 6 }, () => b.call(run.id, "fetch", ["https://api.example.com/"]));
    await vi.waitFor(() => expect(started).toBe(4));
    await new Promise((r) => setTimeout(r, 5));
    expect(started).toBe(4);
    b.killAll();
    expect((await Promise.all(calls)).every((a) => !a.ok)).toBe(true);
    expect(started).toBe(4);
  });

  it("at most 16 calls in flight", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { b } = core({ data: { run: () => gate.then(() => null) } });
    const run = b.startRun("k");
    const calls = Array.from({ length: 17 }, () => b.call(run.id, "data.get", ["tickets"]));
    expect(await calls[16]).toMatchObject({ ok: false, refused: expect.stringMatching(/too many/i) });
    release();
    await Promise.all(calls);
    expect(await b.call(run.id, "data.get", ["tickets"])).toMatchObject({ ok: true });
  });

  it("only done writes are counted, and a store error becomes a refusal", async () => {
    let broken = false;
    const { b } = core({
      grant: { ...grant, collection: (name) => name === "tickets" },
      data: { run: async () => { if (broken) throw new Error("The record is too large"); return null; } },
    });
    const run = b.startRun("k");
    expect(await b.call(run.id, "data.put", ["tickets", { key: "x" }])).toMatchObject({ ok: true });
    broken = true;
    expect(await b.call(run.id, "data.put", ["tickets", { key: "x" }])).toEqual({ ok: false, refused: "The record is too large" });
    expect(b.endRun(run.id)).toEqual({ writes: 1 });
  });

  it("log lines are one line, uncut, and a failing log never fails the call", async () => {
    const { b, seen } = core();
    const run = b.startRun("k");
    await b.call(run.id, "log", ["info", "x".repeat(5000)]);
    expect((seen.logs[0] as [string, string])[1]).toHaveLength(5000);
    await b.call(run.id, "log", ["warn", "a\nb\u0000c"]);
    expect(seen.logs[1]).toEqual(["warn", "a b c"]);
    const failing = core({ log: async () => { throw new Error("refused"); } }).b;
    const other = failing.startRun("k");
    expect(await failing.call(other.id, "log", ["info", "x"])).toMatchObject({ ok: true });
    expect(await failing.call(other.id, "nope", [])).toMatchObject({ ok: false });
  });
});
