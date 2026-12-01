import { promises as fs } from "node:fs";
import path from "node:path";
import { MOD_ID } from "@humanharness/mod-sdk";
import { CORE_MOD_LIST } from "./core-mod-list";
import { type ResolvedMod, entryFile } from "./resolve";

/**
 * `hh-mod://<id>/ui.js`: a mod's built ui part, for the window (minimal-core 0b2). Registered before "ready"; no
 * bypassCSP. CORS-enabled: the window (file://) imports it as a module, a cross-origin request.
 */
export const MOD_SCHEME = { scheme: "hh-mod", privileges: { standard: true, secure: true, corsEnabled: true } } as const;

type Scheme = { scheme: string; privileges?: Readonly<Record<string, boolean>> };

/**
 * `protocol` with its one registration (Electron takes one call, before "ready") also naming the privileged schemes of
 * the core mods the harness declares (core-mod-list.ts). A scheme already in the call is not named twice.
 */
export function withModSchemes(
  protocol: { registerSchemesAsPrivileged(schemes: Scheme[]): void },
  declared: Readonly<Record<string, unknown>> | undefined,
  list: Readonly<Record<string, { schemes?: readonly Scheme[] }>> = CORE_MOD_LIST,
) {
  return {
    registerSchemesAsPrivileged(schemes: readonly Scheme[]): void {
      const all = [...schemes];
      for (const [id, mod] of Object.entries(list)) {
        if (!declared || !Object.hasOwn(declared, id) || declared[id] === false) continue;
        for (const s of mod.schemes ?? []) if (!all.some((a) => a.scheme === s.scheme)) all.push(s);
      }
      protocol.registerSchemesAsPrivileged(all);
    },
  };
}

export interface SchemeMod {
  mod: ResolvedMod;
  on: boolean;
}

const notFound = () => new Response("Not found", { status: 404, headers: { "content-type": "text/plain", "cache-control": "no-store" } });

/**
 * Answers one `hh-mod` request: the built ui of mod `<id>` when it is on and not a core mod (the core's ui ships with
 * the window), from the user layer's build, the harness's build or the mod folder's `ui` file. Anything else is 404.
 */
export async function serveModUi(url: string, d: { mod(id: string): SchemeMod | undefined; buildDir(id: string): string }): Promise<Response> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return notFound();
  }
  if (u.protocol !== `${MOD_SCHEME.scheme}:` || u.pathname !== "/ui.js" || u.username || u.port) return notFound();
  // The only query is the window's cache buster, `?v=<version>`: a new one makes it import the rebuilt ui again.
  const keys = [...u.searchParams.keys()];
  if (u.search && (keys.length !== 1 || keys[0] !== "v" || !u.searchParams.get("v"))) return notFound();
  const id = u.hostname;
  if (!MOD_ID.test(id)) return notFound();
  const m = d.mod(id);
  if (!m || !m.on || m.mod.shipped === "core" || m.mod.json.id !== id || m.mod.json.ui === undefined) return notFound();
  // `ui` is checked inside the folder by mod.json's schema; a build's file has a fixed name.
  const file = m.mod.user ? path.join(d.buildDir(id), "ui.js") : entryFile(m.mod, "ui")!.file;
  try {
    const body = await fs.readFile(file);
    return new Response(body, { status: 200, headers: { "content-type": "text/javascript", "cache-control": "no-store", "access-control-allow-origin": "*" } });
  } catch {
    return notFound();
  }
}
