// The JSON Schema allowlist and its zod builder: tools' schemas, mod agent answers and agent tools. No Node API.
import { z } from "zod";

const SCHEMA_WORDS = new Set([
  "type", "properties", "required", "additionalProperties", "items", "enum", "const", "anyOf", "minimum", "maximum",
  "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "minItems", "maxItems", "uniqueItems",
  "default", "title", "description", "$schema",
]);
const SCHEMA_TYPES = new Set(["string", "number", "integer", "boolean", "null", "array", "object"]);
/** Words that only mean something for one type: dropped when a list of types is split (`narrow`). */
const WORDS_OF: Record<string, readonly string[]> = {
  object: ["properties", "required", "additionalProperties"],
  array: ["items", "minItems", "maxItems", "uniqueItems"],
  string: ["minLength", "maxLength"],
  number: ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"],
  integer: ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"],
};
/** What may sit next to `anyOf`: annotations only, so a union never mixes with constraints. */
const ANNOTATIONS = new Set(["anyOf", "default", "title", "description", "$schema"]);
/** The `$schema` URIs taken, at the top only: both read exclusiveMinimum/Maximum as numbers (draft-04 does not). */
const SCHEMA_URIS = new Set(["https://json-schema.org/draft/2020-12/schema", "http://json-schema.org/draft-07/schema#", "http://json-schema.org/draft-07/schema"]);
/** Property names that would reach an object's prototype once the zod shape is built. */
const UNSAFE_NAMES = new Set(["__proto__", "constructor", "prototype"]);
const COUNTS = ["minLength", "maxLength", "minItems", "maxItems"];
const BOUNDS = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"];
const isPlain = (v: unknown) => v === null || ["string", "boolean"].includes(typeof v) || (typeof v === "number" && Number.isFinite(v));
const MAX_DEPTH = 8;
const MAX_NODES = 200;

type SchemaNode = Record<string, unknown>;

const isNode = (v: unknown): v is SchemaNode => typeof v === "object" && v !== null && !Array.isArray(v);
/** The node's type names: `type` may be one name or a list (spike S8). */
const typesOf = (node: SchemaNode): string[] => (typeof node.type === "string" ? [node.type] : Array.isArray(node.type) ? (node.type as string[]) : []);

/**
 * Null when `schema` uses only the allowlist (Decision 3), else why not. No keyword that compiles a regex in main
 * (`pattern`, `patternProperties`, `format`) or that points elsewhere (`$ref`) is accepted (B11). Object keywords
 * need `"type": "object"`, and `required` names declared properties only, so the zod we build matches the schema.
 */
export function checkSchemaSubset(schema: unknown): string | null {
  let nodes = 0;
  const walk = (node: unknown, depth: number): string | null => {
    if (!isNode(node)) return "a schema is an object";
    if (depth > MAX_DEPTH) return `the schema is too deep (more than ${MAX_DEPTH} levels)`;
    if (++nodes > MAX_NODES) return `the schema is too large (more than ${MAX_NODES} parts)`;
    for (const word of Object.keys(node)) if (!SCHEMA_WORDS.has(word)) return `"${word}" is not supported in plugin schemas`;
    const why = checkValues(node, depth);
    if (why) return why;
    if (Object.hasOwn(node, "type")) {
      const t = node.type;
      const list = typeof t === "string" ? [t] : Array.isArray(t) ? t : null;
      if (!list || list.length === 0 || list.some((x) => typeof x !== "string" || !SCHEMA_TYPES.has(x)) || new Set(list).size !== list.length) {
        return `"type" is one of ${[...SCHEMA_TYPES].join(", ")}, or a list of them`;
      }
    }
    const types = typesOf(node);
    // A node with nothing that types it would go to z.fromJSONSchema as "any value", object keys never stripped.
    if (types.length === 0 && !["enum", "const", "anyOf"].some((w) => Object.hasOwn(node, w))) return 'every schema part needs "type", "enum", "const" or "anyOf"';
    if (types.includes("array") && !Object.hasOwn(node, "items")) return '"type": "array" needs "items"';
    const object = types.includes("object");
    if (!object && WORDS_OF.object.some((w) => Object.hasOwn(node, w))) return 'properties, required and additionalProperties need "type": "object"';
    if (object && (Object.hasOwn(node, "enum") || Object.hasOwn(node, "const"))) return "enum and const take plain values, not objects";
    if (Object.hasOwn(node, "anyOf") && Object.keys(node).some((w) => !ANNOTATIONS.has(w))) return '"anyOf" goes with default, title and description only';
    if (Object.hasOwn(node, "additionalProperties") && typeof node.additionalProperties !== "boolean") return `"additionalProperties" takes true or false only`;
    const properties = node.properties;
    if (properties !== undefined) {
      if (!isNode(properties)) return `"properties" is an object`;
      for (const name of Object.keys(properties)) if (UNSAFE_NAMES.has(name)) return `"${name}" can't be a property name`;
      for (const child of Object.values(properties)) {
        const why = walk(child, depth + 1);
        if (why) return why;
      }
    }
    if (Object.hasOwn(node, "required")) {
      const req = node.required;
      if (!Array.isArray(req) || req.some((r) => typeof r !== "string")) return `"required" is a list of property names`;
      for (const r of req as string[]) if (UNSAFE_NAMES.has(r)) return `"${r}" can't be a property name`;
      for (const r of req as string[]) if (!isNode(properties) || !Object.hasOwn(properties, r)) return `"required" names "${r}", which is not in properties`;
    }
    if (Object.hasOwn(node, "items")) {
      const why = walk(node.items, depth + 1);
      if (why) return why;
    }
    if (Object.hasOwn(node, "anyOf")) {
      if (!Array.isArray(node.anyOf) || node.anyOf.length === 0) return `"anyOf" is a non-empty list`;
      for (const child of node.anyOf) {
        const why = walk(child, depth + 1);
        if (why) return why;
      }
    }
    return null;
  };
  return walk(schema, 0);
}

/** Why a keyword of `node` holds a value of the wrong kind, else null: none is dropped or thrown on later. */
function checkValues(node: SchemaNode, depth: number): string | null {
  const has = (w: string) => Object.hasOwn(node, w);
  if (has("$schema") && (depth > 0 || typeof node.$schema !== "string" || !SCHEMA_URIS.has(node.$schema))) {
    return `"$schema" goes at the top only, as draft 2020-12 or draft-07`;
  }
  for (const w of COUNTS) if (has(w) && !(Number.isInteger(node[w]) && (node[w] as number) >= 0)) return `"${w}" is a whole number, 0 or more`;
  for (const w of BOUNDS) if (has(w) && !(typeof node[w] === "number" && Number.isFinite(node[w]))) return `"${w}" is a number`;
  if (has("multipleOf") && !(typeof node.multipleOf === "number" && Number.isFinite(node.multipleOf) && node.multipleOf > 0)) return `"multipleOf" is a number over 0`;
  if (has("enum") && (!Array.isArray(node.enum) || node.enum.length === 0 || !node.enum.every(isPlain))) return `"enum" is a non-empty list of plain values`;
  if (has("const") && !isPlain(node.const)) return `"const" is a plain value`;
  if (has("uniqueItems") && typeof node.uniqueItems !== "boolean") return `"uniqueItems" takes true or false only`;
  for (const w of ["title", "description"]) if (has(w) && typeof node[w] !== "string") return `"${w}" is text`;
  return null;
}

/** An object node sits at or below `node`: it needs our own builder (spike S8). */
const hasObject = (node: SchemaNode): boolean =>
  typesOf(node).includes("object") ||
  (isNode(node.items) && hasObject(node.items)) ||
  (Array.isArray(node.anyOf) && node.anyOf.some((c) => isNode(c) && hasObject(c)));

/** `node` for one of its types: the other types' words, and the outer annotations, left out. */
function narrow(node: SchemaNode, type: string): SchemaNode {
  const drop = new Set(Object.entries(WORDS_OF).flatMap(([t, words]) => (t === type || (type === "integer" && t === "number") ? [] : words)));
  for (const w of ["default", "title", "description"]) drop.add(w);
  // A word both number and integer use stays for either.
  for (const w of WORDS_OF[type] ?? []) drop.delete(w);
  return { ...Object.fromEntries(Object.entries(node).filter(([w]) => !drop.has(w))), type };
}

const union = (options: z.ZodType[]): z.ZodType => (options.length === 1 ? options[0] : z.union(options as [z.ZodType, z.ZodType, ...z.ZodType[]]));

/**
 * One allowlisted node as zod. `z.fromJSONSchema` lets unknown object keys through (spike S8), so every object is
 * built here, as `z.object` (strips), `z.strictObject` (`additionalProperties: false`) or `z.looseObject` (`true`),
 * and so is every array or union with an object below; only nodes with no object below go to `z.fromJSONSchema`.
 */
function build(node: SchemaNode): z.ZodType {
  if (!hasObject(node)) return z.fromJSONSchema(node as never);
  const types = typesOf(node);
  let out: z.ZodType;
  if (Array.isArray(node.anyOf)) out = union(node.anyOf.map((c) => build(c as SchemaNode)));
  else if (types.length > 1) out = union(types.map((t) => build(narrow(node, t))));
  else if (types[0] === "object") {
    const properties = isNode(node.properties) ? node.properties : {};
    const required = new Set(Array.isArray(node.required) ? (node.required as string[]) : []);
    const shape = Object.fromEntries(
      Object.entries(properties).map(([name, child]) => {
        const s = build(child as SchemaNode);
        return [name, required.has(name) ? s : s.optional()];
      }),
    );
    out = node.additionalProperties === false ? z.strictObject(shape) : node.additionalProperties === true ? z.looseObject(shape) : z.object(shape);
  } else {
    // An array whose items hold an object.
    let list = z.array(build(node.items as SchemaNode));
    if (typeof node.minItems === "number") list = list.min(node.minItems);
    if (typeof node.maxItems === "number") list = list.max(node.maxItems);
    out = node.uniqueItems === true ? list.refine((xs) => new Set(xs.map((x) => JSON.stringify(x))).size === xs.length, { message: "Items must be unique" }) : list;
  }
  if (node.default !== undefined) out = out.default(structuredClone(node.default) as never);
  const meta = Object.fromEntries((["title", "description"] as const).filter((w) => typeof node[w] === "string").map((w) => [w, node[w] as string]));
  return Object.keys(meta).length > 0 ? out.meta(meta) : out;
}

/** A JSON Schema as zod; throws with the reason when it leaves the allowlist (Decision 3, spike S8). */
export function jsonSchemaToZod(schema: unknown): z.ZodType {
  const why = checkSchemaSubset(schema);
  if (why) throw new Error(why);
  return build(schema as SchemaNode);
}

/**
 * zod's JSON Schema in the allowlist's words: drops the bounds `.int()` adds on its own (±MAX_SAFE_INTEGER, noise,
 * not the author's limit) and writes `z.looseObject`'s `additionalProperties: {}` as the `true` it means.
 */
export function tidyJsonSchema(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(tidyJsonSchema);
  if (!isNode(v)) return v;
  const out: SchemaNode = {};
  for (const [k, x] of Object.entries(v)) {
    if (v.type === "integer" && ((k === "maximum" && x === Number.MAX_SAFE_INTEGER) || (k === "minimum" && x === Number.MIN_SAFE_INTEGER))) continue;
    if (k === "additionalProperties" && isNode(x) && Object.keys(x).length === 0) {
      out[k] = true;
      continue;
    }
    out[k] = tidyJsonSchema(x);
  }
  return out;
}
