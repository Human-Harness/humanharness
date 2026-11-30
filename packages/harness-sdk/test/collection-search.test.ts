import { describe, expect, it } from "vitest";
import { z } from "zod";
import { collectionSchema, searchFields } from "../src/data";

const people = { scoped: false, key: "id", agent: "none" as const, schema: z.object({ id: z.string(), name: z.string(), bio: z.string().optional() }) };

describe("search on a harness collection (search spec D4, §7)", () => {
  it("is optional: a collection without it parses as before", () => {
    expect(collectionSchema.parse(people)).not.toHaveProperty("search");
  });

  it("names fields of the schema: a title and one or up to five text fields", () => {
    const c = collectionSchema.parse({ ...people, search: { title: "name", text: ["bio"] } });
    expect(c.search).toEqual({ title: "name", text: ["bio"] });
    expect(searchFields(c.search!)).toEqual(["name", "bio"]);
    expect(searchFields({ title: "name", text: "bio" })).toEqual(["name", "bio"]);
    expect(searchFields({ title: "name" })).toEqual(["name"]);
    expect(collectionSchema.safeParse({ ...people, search: { title: "name", text: ["a", "b", "c", "d", "e", "f"] } }).success).toBe(false);
  });

  it("refuses a field the schema doesn't have", () => {
    const r = collectionSchema.safeParse({ ...people, search: { title: "nope", text: "bio" } });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message)).toContain('"nope" is not a field of the schema');
  });

  it("takes five text fields and refuses an unknown setting", () => {
    const wide = { scoped: false, key: "id", agent: "none" as const, schema: z.object({ id: z.string(), a: z.string(), b: z.string(), c: z.string(), d: z.string(), e: z.string() }) };
    expect(collectionSchema.parse({ ...wide, search: { title: "id", text: ["a", "b", "c", "d", "e"] } }).search?.text).toHaveLength(5);
    const r = collectionSchema.safeParse({ ...people, search: { title: "name", panel: "main" } });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.code)).toContain("unrecognized_keys");
  });

  it('a collection hidden from the agent (agent: "none") may set it: search is the person\'s', () => {
    expect(collectionSchema.safeParse({ ...people, search: { title: "name" } }).success).toBe(true);
  });
});
