import { describe, expect, it } from "vitest";
import { checkSchemaSubset, jsonSchemaToZod, tidyJsonSchema, z } from "../src/index";

describe("JSON Schema allowlist (Decision 3, B11)", () => {
  it.each([
    [{ type: "string", pattern: "^(a+)+$" }, "pattern"],
    [{ type: "object", patternProperties: { x: {} } }, "patternProperties"],
    [{ type: "string", format: "email" }, "format"],
    [{ $ref: "#/$defs/x" }, "\\$ref"],
    [{ not: { type: "string" } }, "not"],
    [{ type: "object", additionalProperties: { type: "string" } }, "additionalProperties"],
    [{ type: "object", properties: { a: { type: "string", pattern: "x" } } }, "pattern"],
    [{ type: "array", items: { type: "string", format: "uri" } }, "format"],
    [{ anyOf: [{ type: "string" }, { $ref: "#" }] }, "\\$ref"],
    [{ type: "regex" }, "type"],
    [{ type: "string", properties: { a: { type: "string" } } }, "object"],
    [{ type: "object", properties: { a: { type: "string" } }, required: ["b"] }, "required"],
  ])("refuses %j", (schema, word) => {
    expect(checkSchemaSubset(schema)).toMatch(new RegExp(word));
    expect(() => jsonSchemaToZod(schema)).toThrow();
  });

  // A node with no type would go to z.fromJSONSchema as "any value", nested objects and their keys included.
  const untyped: [string, unknown][] = [
    ["an empty node", {}],
    ["an array with no items", { type: "array" }],
    ["a list of types with array and no items", { type: ["array", "null"] }],
    ["an untyped anyOf branch", { anyOf: [{}] }],
    ["annotations only", { title: "x", default: 1 }],
  ];
  const nested = (node: unknown): [string, unknown][] => [
    ["at the top", node],
    ["in properties", { type: "object", properties: { a: node } }],
    ["in items", { type: "array", items: node }],
    ["in anyOf", { anyOf: [{ type: "string" }, node] }],
  ];
  it.each(untyped.flatMap(([what, node]) => nested(node).map(([where, s]) => [`${what} ${where}`, s] as const)))("refuses %s", (_, schema) => {
    expect(checkSchemaSubset(schema)).toMatch(/type|items/);
    expect(() => jsonSchemaToZod(schema)).toThrow();
  });

  it("a node typed by enum, const or anyOf alone is accepted", () => {
    expect(jsonSchemaToZod({ enum: ["a", 1, null] }).safeParse(1).success).toBe(true);
    expect(jsonSchemaToZod({ const: "x" }).safeParse("y").success).toBe(false);
    expect(jsonSchemaToZod({ anyOf: [{ type: "string" }, { const: 1 }] }).safeParse(1).success).toBe(true);
  });

  it.each([
    [{ type: "string", maxLength: "3" }, "maxLength"],
    [{ type: "string", minLength: -1 }, "minLength"],
    [{ type: "string", minLength: 1.5 }, "minLength"],
    [{ type: "array", items: { type: "string" }, maxItems: "1" }, "maxItems"],
    [{ type: "array", items: { type: "string" }, minItems: -2 }, "minItems"],
    [{ type: "number", minimum: "0" }, "minimum"],
    [{ type: "number", maximum: null }, "maximum"],
    [{ type: "number", exclusiveMinimum: true }, "exclusiveMinimum"],
    [{ type: "number", exclusiveMaximum: "1" }, "exclusiveMaximum"],
    [{ type: "number", multipleOf: 0 }, "multipleOf"],
    [{ type: "number", multipleOf: -2 }, "multipleOf"],
    [{ type: "string", enum: "abc" }, "enum"],
    [{ type: "string", enum: [] }, "enum"],
    [{ enum: [{ a: 1 }] }, "enum"],
    [{ const: { a: 1 } }, "const"],
    [{ type: "array", items: { type: "string" }, uniqueItems: "yes" }, "uniqueItems"],
    [{ type: "string", title: 3 }, "title"],
    [{ type: "string", description: [] }, "description"],
    [{ $schema: "http://json-schema.org/draft-04/schema#", type: "number", exclusiveMinimum: true }, "\\$schema"],
    [{ $schema: 1, type: "string" }, "\\$schema"],
    [{ type: "object", properties: { a: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "string" } } }, "\\$schema"],
    [{ type: "array", items: { $schema: "http://json-schema.org/draft-07/schema#", type: "string" } }, "\\$schema"],
  ])("refuses a bad keyword value in %j", (schema, word) => {
    expect(checkSchemaSubset(schema)).toMatch(new RegExp(word));
    expect(() => jsonSchemaToZod(schema)).toThrow(new RegExp(word));
  });

  it("takes $schema at the top for draft 2020-12 and draft-07", () => {
    for (const uri of ["https://json-schema.org/draft/2020-12/schema", "http://json-schema.org/draft-07/schema#", "http://json-schema.org/draft-07/schema"]) {
      expect(checkSchemaSubset({ $schema: uri, type: "number", exclusiveMinimum: 0 })).toBeNull();
      expect(jsonSchemaToZod({ $schema: uri, type: "number", exclusiveMinimum: 0 }).safeParse(0).success).toBe(false);
    }
  });

  it.each(["__proto__", "constructor", "prototype"])("refuses %s as a property name, and in required", (name) => {
    const props = JSON.parse(`{"${name}": {"type": "string"}}`);
    expect(checkSchemaSubset({ type: "object", properties: props })).toMatch(new RegExp(name));
    expect(checkSchemaSubset({ type: "object", properties: { a: { type: "object", properties: props } } })).toMatch(new RegExp(name));
    expect(checkSchemaSubset({ type: "object", properties: props, required: [name] })).toMatch(new RegExp(name));
  });

  it("refuses depth over 8 and more than 200 nodes", () => {
    let deep: object = { type: "string" };
    for (let i = 0; i < 9; i++) deep = { type: "array", items: deep };
    expect(checkSchemaSubset(deep)).toMatch(/deep/);
    const wide = { type: "object", properties: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`f${i}`, { type: "string" }])) };
    expect(checkSchemaSubset(wide)).toMatch(/large/);
  });

  it("converts to zod that accepts and refuses like the JSON Schema", () => {
    const s = jsonSchemaToZod({ type: "object", properties: { n: { type: "integer", minimum: 1 }, t: { type: "string", enum: ["a", "b"] } }, required: ["n"] });
    expect(s).toBeInstanceOf(z.ZodObject);
    expect(s.safeParse({ n: 2, t: "a" }).success).toBe(true);
    expect(s.safeParse({ n: 0 }).success).toBe(false);
    expect(s.safeParse({ n: 1.5 }).success).toBe(false);
    expect(s.safeParse({ n: 1, t: "c" }).success).toBe(false);
    expect(s.safeParse({ t: "a" }).success).toBe(false);
    // Unknown keys are dropped, as a harness collection's zod object does (data.md).
    expect(s.parse({ n: 1, extra: true })).toEqual({ n: 1 });
  });

  it("drops unknown keys at every level, through items and anyOf too (spike S8)", () => {
    const s = jsonSchemaToZod({
      type: "object",
      properties: {
        n: { type: "object", properties: { c: { type: "string" } } },
        list: { type: "array", items: { type: "object", properties: { d: { type: "number" } }, required: ["d"] } },
        either: { anyOf: [{ type: "object", properties: { e: { type: "boolean" } }, required: ["e"] }, { type: "null" }] },
      },
    });
    expect(s.parse({ n: { c: "y", deep: 1 }, list: [{ d: 1, x: 2 }], either: { e: true, y: 3 }, extra: 1 })).toEqual({ n: { c: "y" }, list: [{ d: 1 }], either: { e: true } });
    expect(s.parse({ either: null })).toEqual({ either: null });
    expect(s.safeParse({ list: [{}] }).success).toBe(false);
  });

  it("additionalProperties false refuses unknown keys, true keeps them", () => {
    const strict = jsonSchemaToZod({ type: "object", properties: { a: { type: "string" } }, additionalProperties: false });
    expect(strict.safeParse({ a: "x", b: 1 }).success).toBe(false);
    const loose = jsonSchemaToZod({ type: "object", properties: { a: { type: "string" } }, additionalProperties: true });
    expect(loose.parse({ a: "x", b: 1 })).toEqual({ a: "x", b: 1 });
  });

  it("takes a list of types, with an object among them", () => {
    const s = jsonSchemaToZod({ type: ["object", "null"], properties: { a: { type: "string" } }, required: ["a"] });
    expect(s.parse(null)).toBeNull();
    expect(s.parse({ a: "x", b: 1 })).toEqual({ a: "x" });
    expect(s.safeParse({}).success).toBe(false);
    expect(s.safeParse("x").success).toBe(false);
    const leaf = jsonSchemaToZod({ type: ["string", "number"] });
    expect(leaf.safeParse(1).success).toBe(true);
    expect(leaf.safeParse(true).success).toBe(false);
  });

  it("keeps array bounds, uniqueItems and defaults on built nodes", () => {
    const s = jsonSchemaToZod({ type: "array", items: { type: "object", properties: { k: { type: "string" } } }, minItems: 1, maxItems: 2, uniqueItems: true });
    expect(s.safeParse([]).success).toBe(false);
    expect(s.safeParse([{ k: "a" }, { k: "b" }, { k: "c" }]).success).toBe(false);
    expect(s.safeParse([{ k: "a" }, { k: "a" }]).success).toBe(false);
    expect(s.safeParse([{ k: "a" }, { k: "b" }]).success).toBe(true);
    const d = jsonSchemaToZod({ type: "object", properties: { o: { type: "object", properties: { a: { type: "string" } }, default: { a: "x" } }, s: { type: "string", default: "hi" } } });
    expect(d.parse({})).toEqual({ o: { a: "x" }, s: "hi" });
  });

  it("an empty object schema takes any object and drops its keys", () => {
    expect(jsonSchemaToZod({ type: "object", properties: {} }).parse({ a: 1 })).toEqual({});
    expect(jsonSchemaToZod({ type: "object" }).parse({ a: 1 })).toEqual({});
  });
});

describe("tidyJsonSchema", () => {
  it("z.looseObject's additionalProperties {} is written as true, which the allowlist takes", () => {
    const tidy = tidyJsonSchema(z.toJSONSchema(z.looseObject({ k: z.string() })));
    expect(tidy).toMatchObject({ additionalProperties: true });
    expect(checkSchemaSubset(tidy)).toBeNull();
  });

  it("drops the safe-integer bounds .int() adds and keeps the author's own", () => {
    expect(tidyJsonSchema(z.toJSONSchema(z.number().int()))).not.toHaveProperty("maximum");
    expect(tidyJsonSchema(z.toJSONSchema(z.number().int().min(0).max(9)))).toMatchObject({ minimum: 0, maximum: 9 });
  });
});
