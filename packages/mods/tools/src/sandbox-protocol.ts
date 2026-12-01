import path from "node:path";

/**
 * What the sandbox window's protocol (tool-protocol.ts) builds on: the policy every response carries, and the checks of
 * a path and of an `rpc` payload. Pure functions over plain inputs; what reaches them comes from a page assumed hostile.
 */

/** Sent as a header on every sandbox response (spike S3): no network, no frames, no workers (B2). */
export const SANDBOX_CSP = "default-src 'none'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const inside = (root: string, file: string): boolean => {
  const rel = path.relative(root, file);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

/**
 * Whether `json` nests deeper than `max`, counted in one pass over the text (brackets inside strings skipped), so a
 * deeply nested payload is refused before JSON.parse spends time on it or a recursive reader overflows on its result.
 */
export function tooDeep(json: string, max: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++; // backslash: skip the escaped character
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) inString = true;
    else if (c === 0x5b || c === 0x7b) {
      if (++depth > max) return true;
    } else if (c === 0x5d || c === 0x7d) depth--;
  }
  return false;
}

export const plain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
export const only = (v: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(v).every((k) => keys.includes(k));
export const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
