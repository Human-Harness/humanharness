import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectionSchema, z } from "@humanharness/harness-sdk";
import { APP_SCOPE, DataStore } from "@humanharness/workspace";
import { searchData, searchableCollection } from "../src/data-sources";
import { inProcessBuild } from "../src/runner";
import { SearchService } from "../src/service";
import { searchDir } from "../src/store";

const collections = {
  people: collectionSchema.parse({ scoped: false, key: "id", agent: "none", schema: z.object({ id: z.string(), name: z.string() }), search: { title: "name" } }),
};
let tmp: string;
let a: string;
let b: string;
let userData: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hh-search-wiring-"));
  a = path.join(tmp, "A");
  b = path.join(tmp, "B");
  userData = path.join(tmp, "userData");
  for (const d of [a, b]) fs.mkdirSync(d, { recursive: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const ctx = { who: "app" as const, scope: APP_SCOPE };

function wired(o: { dataDelayMs?: number } = {}) {
  let current: string | null = a;
  const stores = new Map<string, DataStore>();
  const store = (base: string) => {
    if (!stores.has(base)) stores.set(base, new DataStore(base, collections));
    return stores.get(base)!;
  };
  const data = searchData({
    current: async () => current,
    collections: () => collections,
    scoped: () => false,
    scopes: async () => [],
    store,
  });
  const sources = vi.spyOn(data, "sources");
  const svc = new SearchService({
    userData: () => userData,
    base: async () => current,
    scoped: () => false,
    openScope: async () => null,
    scopeTitles: async () => new Map(),
    references: async () => [],
    memory: async () => [],
    extraDenied: async () => [],
    status: () => {},
    runner: inProcessBuild(),
    reveal: vi.fn(async () => true),
    storeDelayMs: 10,
    data,
    ...(o.dataDelayMs !== undefined ? { dataDelayMs: o.dataDelayMs } : {}),
  });
  return { svc, store, data, sources, setCurrent: (c: string | null) => (current = c) };
}
const indexOf = (base: string) => {
  const dir = searchDir(userData, base);
  return ["index.json", "files.json"].map((f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), "utf8") : "")).join("\n");
};

describe("search data wiring (search spec D4): no index ever crosses profiles", () => {
  it("after a profile switch, a refresh of the old index reads nothing of the new profile", async () => {
    const t = wired();
    await t.store(a).put("people", { id: "1", name: "Annabel" }, ctx);
    await t.svc.query("", {});
    await t.svc.whenIdle();
    t.setCurrent(b);
    await t.store(b).put("people", { id: "2", name: "Bartholomew" }, ctx);
    t.svc.dataChanged();
    await t.svc.whenIdle();
    await t.svc.flush();
    const old = indexOf(a);
    expect(old).toContain("Annabel");
    expect(old).not.toContain("Bartholomew");
  });

  it("the new profile's index, once ⌘K swaps to it, has its own records only", async () => {
    const t = wired();
    await t.store(a).put("people", { id: "1", name: "Annabel" }, ctx);
    await t.svc.query("", {});
    t.setCurrent(b);
    await t.store(b).put("people", { id: "2", name: "Bartholomew" }, ctx);
    const answer = await t.svc.query("bartholomew", {});
    expect(answer.ok && answer.counts.data).toBe(1);
    const other = await t.svc.query("annabel", {});
    expect(other.ok && other.counts.data).toBe(0);
    await t.svc.flush();
  });

  it("an invalid config (no active base) keeps the index's records", async () => {
    const t = wired();
    await t.store(a).put("people", { id: "1", name: "Annabel" }, ctx);
    await t.svc.query("", {});
    t.setCurrent(null);
    t.svc.dataChanged();
    await t.svc.whenIdle();
    await t.svc.flush();
    expect(indexOf(a)).toContain('"title":"Annabel"');
  });

  it("a source list that fails keeps every record, and is logged once until it works again", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const t = wired();
    await t.store(a).put("people", { id: "1", name: "Annabel" }, ctx);
    await t.svc.query("", {});
    t.sources.mockRejectedValue(new Error("broken"));
    for (let i = 0; i < 3; i++) {
      t.svc.dataChanged();
      await t.svc.whenIdle();
    }
    await t.svc.flush();
    expect(indexOf(a)).toContain('"title":"Annabel"');
    expect(errors.mock.calls.filter(([m]) => m === "Could not list the searchable collections")).toHaveLength(1);
  });

  it("D0: a change before search was first opened reads nothing", async () => {
    const t = wired({ dataDelayMs: 5 });
    t.svc.dataChanged();
    await new Promise((r) => setTimeout(r, 20));
    await t.svc.whenIdle();
    expect(t.sources).not.toHaveBeenCalled();
    expect(fs.existsSync(searchDir(userData, a))).toBe(false);
  });

  it("a burst of changes within dataDelayMs is one refresh, at its end", async () => {
    const t = wired({ dataDelayMs: 30 });
    await t.svc.query("", {});
    const before = t.sources.mock.calls.length;
    for (let i = 0; i < 5; i++) t.svc.dataChanged();
    expect(t.sources.mock.calls.length).toBe(before);
    await t.svc.whenIdle();
    expect(t.sources.mock.calls.length).toBe(before + 1);
    await t.svc.flush();
  });

  it("only searchable collections ask for a refresh", () => {
    expect(searchableCollection({ ...collections, plain: { ...collections.people, search: undefined } }, "people")).toBe(true);
    expect(searchableCollection({ ...collections, plain: { ...collections.people, search: undefined } }, "plain")).toBe(false);
    expect(searchableCollection(collections, "toString")).toBe(false);
  });
});
