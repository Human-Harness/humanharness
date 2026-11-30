import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { collectionSchema, z } from "@humanharness/harness-sdk";
import { APP_SCOPE, DataStore, isDataWrite } from "../src/index";

const items = { items: collectionSchema.parse({ scoped: false, key: "id", agent: "read", schema: z.object({ id: z.string(), n: z.number() }) }) };
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "hh-data-dir-"));
const app = { who: "app" as const, scope: APP_SCOPE };

describe("DataStore default location", () => {
  it("files go to .harness/data/ and the stamps to .harness/data-meta/", async () => {
    const base = await tmp();
    await new DataStore(base, items).put("items", { id: "a", n: 1 }, app);
    await expect(fs.access(path.join(base, ".harness", "data", "_app", "items.json"))).resolves.toBeUndefined();
    await expect(fs.access(path.join(base, ".harness", "data-meta", "_app", "items.json"))).resolves.toBeUndefined();
  });
});

describe("replaceAll (§4.2)", () => {
  it("replaces every record in one write, checked like put", async () => {
    const s = new DataStore(await tmp(), items);
    const changes: unknown[] = [];
    s.onChange((c) => changes.push(c));
    await s.put("items", { id: "old", n: 0 }, app);
    await s.replaceAll("items", [{ id: "b", n: 2 }, { id: "a", n: 1 }], app);
    expect((await s.readAll("items", APP_SCOPE)).records).toEqual([{ id: "a", n: 1 }, { id: "b", n: 2 }]);
    expect(changes.at(-1)).toEqual({ collection: "items", scope: APP_SCOPE, who: "app", op: "replaceAll" });
    expect(Object.keys(await s.changedAt("items", APP_SCOPE)).sort()).toEqual(["a", "b"]);
  });
  it("refuses a duplicate key or an invalid record and leaves the file as it was", async () => {
    const s = new DataStore(await tmp(), items);
    await s.put("items", { id: "keep", n: 0 }, app);
    await expect(s.replaceAll("items", [{ id: "a", n: 1 }, { id: "a", n: 2 }], app)).rejects.toThrow(/twice|duplicate/);
    await expect(s.replaceAll("items", [{ id: "a", n: "x" }], app)).rejects.toThrow();
    expect((await s.readAll("items", APP_SCOPE)).records).toEqual([{ id: "keep", n: 0 }]);
  });
  it("the agent can't replaceAll a read collection", async () => {
    const s = new DataStore(await tmp(), items);
    await expect(s.replaceAll("items", [], { who: "agent", scope: APP_SCOPE })).rejects.toThrow(/refused|not/);
  });
  it("runs the rules for each new, changed and removed record against the previous file", async () => {
    const seen: [unknown, unknown][] = [];
    const ruled = {
      items: collectionSchema.parse({
        scoped: false,
        key: "id",
        agent: "read",
        schema: z.object({ id: z.string(), n: z.number() }),
        rules: (next: { n: number } | null, prev: unknown) => {
          seen.push([next, prev]);
          return next === null || next.n < 10 || "too big";
        },
      }),
    };
    const s = new DataStore(await tmp(), ruled);
    await s.put("items", { id: "same", n: 1 }, app);
    await s.put("items", { id: "gone", n: 2 }, app);
    await s.put("items", { id: "changed", n: 3 }, app);
    seen.length = 0;
    await s.replaceAll("items", [{ id: "same", n: 1 }, { id: "changed", n: 4 }, { id: "new", n: 5 }], app);
    expect(seen).toEqual([
      [null, { id: "gone", n: 2 }],
      [{ id: "changed", n: 4 }, { id: "changed", n: 3 }],
      [{ id: "new", n: 5 }, null],
    ]);
    await expect(s.replaceAll("items", [{ id: "x", n: 99 }], app)).rejects.toThrow(/too big/);
    expect((await s.readAll("items", APP_SCOPE)).records.map((r) => r.id)).toEqual(["changed", "new", "same"]);
  });
  it("checks the removals first, so a record can take over a removed one's unique value", async () => {
    const unique = {
      items: collectionSchema.parse({
        scoped: false,
        key: "id",
        agent: "read",
        schema: z.object({ id: z.string(), n: z.number() }),
        rules: (next: { id: string; n: number } | null, _prev: unknown, ctx: { records: (n: string) => { id: string; n: number }[] }) =>
          next === null || !ctx.records("items").some((r) => r.id !== next.id && r.n === next.n) || "n is taken",
      }),
    };
    const s = new DataStore(await tmp(), unique);
    await s.put("items", { id: "a", n: 1 }, app);
    await s.replaceAll("items", [{ id: "b", n: 1 }], app);
    expect((await s.readAll("items", APP_SCOPE)).records).toEqual([{ id: "b", n: 1 }]);
  });
  it("leaves an unchanged record's stamp alone whatever its key order", async () => {
    const loose = { items: collectionSchema.parse({ scoped: false, key: "id", agent: "read", schema: z.object({ id: z.string(), m: z.record(z.string(), z.number()) }) }) };
    const base = await tmp();
    let now = new Date("2026-01-01T00:00:00Z");
    const s = new DataStore(base, loose, { now: () => now });
    await s.put("items", { id: "a", m: { y: 2, x: 1 } }, app);
    now = new Date("2026-02-01T00:00:00Z");
    await s.replaceAll("items", [{ id: "a", m: { x: 1, y: 2 } }], app);
    expect(await s.changedAt("items", APP_SCOPE)).toEqual({ a: "2026-01-01T00:00:00.000Z" });
  });
});

describe("isDataWrite", () => {
  it("counts replaceAll as a write", () => {
    for (const op of ["put", "patch", "delete", "replaceAll"]) expect(isDataWrite({ op, collection: "c" })).toBe(true);
    for (const op of ["get", "query"]) expect(isDataWrite({ op, collection: "c" })).toBe(false);
  });
});
