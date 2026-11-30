// The core alone (minimal-core 1a): Sidekick is a core mod, so the shell's main builds its services with no mods, has
// no Sidekick object and imports no Sidekick module.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sidekickCollection } from "@humanharness/harness-sdk";
import { DataStore } from "@humanharness/workspace";

vi.mock("electron", () => ({ app: { getPath: () => os.tmpdir() }, dialog: {}, shell: {} }));

const { createAppServices } = await import("../src/main/app-services");
type Deps = Parameters<typeof createAppServices>[0];

const main = path.resolve(import.meta.dirname, "../src/main");

let base: string;
beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), "hh-core-alone-"));
});
afterEach(() => fs.rm(base, { recursive: true, force: true }));

/** The app services' deps with nothing running: no task, no history, no mods. */
function deps(o: Partial<Deps> = {}): Deps {
  const tasks = { isBusy: () => false, chatScope: async () => "_app", trailerNow: async () => undefined, runningTask: async () => null } as unknown as ReturnType<Deps["tasks"]>;
  return {
    harness: () => ({ id: "h", name: "H", actions: {}, data: {} }) as never,
    config: () => ({ load: async () => ({}) }) as never,
    guards: { turnBlocked: () => null } as never,
    quitting: () => false,
    moving: () => null,
    window: () => null,
    tasks: () => tasks,
    jobsHost: () => null,
    profilesCtl: () => null,
    settingsCtl: () => null,
    engineIpc: () => null,
    validConfig: async () => ({ folder: base, engineId: "claude" }) as never,
    baseOf: (c) => c.folder,
    scoped: () => false,
    activeScope: async () => false,
    dataStoreFor: (b) => new DataStore(b, {}),
    scopeStoreFor: () => ({ list: async () => [] }) as never,
    scopesView: async () => ({ list: [] }) as never,
    currentHistory: async () => null,
    currentBase: async () => base,
    ownCommits: () => false,
    closeRuntime: async () => {},
    arrivedInProfile: async () => {},
    workReferences: async () => [],
    ...o,
  };
}

describe("the core alone (minimal-core 1a)", () => {
  it("builds the app services with no mods and no Sidekick object", () => {
    const s = createAppServices(deps());
    expect(Object.keys(s).filter((k) => /sidekick/i.test(k))).toEqual([]);
    // A restore refreshes the settings and search only: nothing of Sidekick's is called.
    expect(() => s.afterRestore()).not.toThrow();
  });

  it("a restore tells the core mods to refresh (Sidekick reads its settings and base again)", () => {
    const refresh = vi.fn(async () => {});
    createAppServices(deps({ modHost: () => ({ refresh }) })).afterRestore();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a commit's paths reach a core mod as `restored(paths)`", () => {
    const restored = vi.fn(async () => {});
    let onCommit: (c: { paths: string[] }) => void = () => {};
    const history = { onCommit: (fn: typeof onCommit) => ((onCommit = fn), () => {}) };
    const s = createAppServices(deps({ modHost: () => ({ refresh: async () => {}, restored }) }));
    s.announceCommits(history as never);
    onCommit({ paths: ["a.md"] });
    expect(restored).toHaveBeenCalledWith(["a.md"]);
  });

  it("a commit reaches a core mod as `historyCommit(paths)` too; a restore alone is no commit", () => {
    const historyCommit = vi.fn(async () => {});
    let onCommit: (c: { paths: string[] }) => void = () => {};
    const history = { onCommit: (fn: typeof onCommit) => ((onCommit = fn), () => {}) };
    const s = createAppServices(deps({ modHost: () => ({ refresh: async () => {}, historyCommit }) }));
    s.announceCommits(history as never);
    onCommit({ paths: ["a.md"] });
    expect(historyCommit).toHaveBeenCalledWith(["a.md"]);
    s.afterRestore();
    expect(historyCommit).toHaveBeenCalledTimes(1);
  });

  it("without a mod store, the `sidekick` collection is no collection of the core's", async () => {
    const s = createAppServices(deps());
    await expect(s.personData({ op: "get", collection: "sidekick", key: "settings" }, { scope: "_app" })).rejects.toThrow(/no collection "sidekick"/);
  });

  it("a mod's own store takes its collection's requests; the harness UI never reaches it", async () => {
    const own = new DataStore(base, { sidekick: sidekickCollection() });
    const s = createAppServices(deps({ modStores: { has: (name) => name === "sidekick", storeFor: (b, name) => (b === base && name === "sidekick" ? own : undefined) } }));
    await s.personData({ op: "get", collection: "sidekick", key: "settings" }, { scope: "_app" });
    await expect(s.harnessUiData({ op: "get", collection: "sidekick", key: "settings" }, {})).rejects.toThrow(/no collection "sidekick"/);
  });

  it("the shell's main imports no Sidekick module", async () => {
    const offenders: string[] = [];
    for (const rel of await fs.readdir(main, { recursive: true })) {
      if (!/\.tsx?$/.test(rel)) continue;
      const text = await fs.readFile(path.join(main, rel), "utf8");
      for (const m of text.matchAll(/(?:\bfrom|^import|\bimport\()\s*"([^"\n]+)"/gm)) if (/sidekick/i.test(m[1])) offenders.push(`${rel}: ${m[1]}`);
      // Sidekick's names from the packages that still re-export them (harness-sdk, runtime, workspace).
      for (const m of text.matchAll(/^import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"@humanharness\/[a-z-]+"/gm)) {
        const names = m[1].split(",").map((n) => n.trim().replace(/^type\s+/, ""));
        for (const n of names) if (/sidekick/i.test(n)) offenders.push(`${rel}: ${n}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no Sidekick file is left in the shell's main", async () => {
    const files = (await fs.readdir(main, { recursive: true })).filter((f) => /sidekick/i.test(path.basename(f)));
    expect(files).toEqual([]);
  });
});

describe("the core without the tools, secrets and backend features (mods step 6a)", () => {
  const read = (file: string) => fs.readFile(path.join(main, file), "utf8");

  it("the app services build with no mods and hold no tools host, connections controller or backend supervisor", () => {
    expect(Object.keys(createAppServices(deps())).filter((k) => /tools|connections|backend/i.test(k))).toEqual([]);
  });

  it("the start-up builds, holds and stops none of them", async () => {
    const start = (await Promise.all(["index.ts", "app-lifecycle.ts"].map(read))).join("\n");
    expect(start).not.toMatch(/\bnew (ToolHost|ConnectionsController|BackendSupervisor)\b/);
    expect(start).not.toMatch(/\b(createToolsHost|registerToolsIpc|registerConnectionsIpc|buildBackend|registerBackendIpc|createBackendWiring|connections)\(/);
    expect(start).not.toMatch(/\bd\.(toolsHost|backend|backendReady|backendRebase|connections)\b/);
  });

  it("the shell's main imports nothing from the tools, the connections or the backend", async () => {
    // The folders that held them, and the three mods' own: the core never takes a value or a type from them.
    const gone = /(^|\/)(tools|backend)(\/|$)|secrets\/connections|mods\/(tools|secrets|backend)(\/|$)|@humanharness\/mod-(tools|secrets|backend)\b/;
    const offenders: string[] = [];
    for (const rel of await fs.readdir(main, { recursive: true })) {
      if (!/\.tsx?$/.test(rel)) continue;
      for (const m of (await read(rel)).matchAll(/(?:\bfrom|^import|\bimport\()\s*"([^"\n]+)"/gm)) if (gone.test(m[1])) offenders.push(`${rel}: ${m[1]}`);
    }
    expect(offenders).toEqual([]);
  });

  it("their folders are gone, `secrets` keeps the key store only, and the shell exports no ./tools", async () => {
    for (const folder of ["tools", "backend"]) await expect(fs.stat(path.join(main, folder)), folder).rejects.toThrow(/ENOENT/);
    expect((await fs.readdir(path.join(main, "secrets"))).sort()).toEqual(["safe-storage.ts", "secret-store.ts", "test-crypto.ts"]);
    const pkg = JSON.parse(await read("../../package.json")) as { exports: Record<string, string> };
    expect(Object.keys(pkg.exports)).not.toContain("./tools");
  });

  it("the mods' own start still waits for the app's window, which the start-up says is open", async () => {
    const start = await read("app-lifecycle.ts");
    expect(start).toContain("d.windowOpened = agent.windowOpened;");
    expect(start).toContain("await createWindow();");
    expect(start.indexOf("d.windowOpened()")).toBeGreaterThan(start.indexOf("await createWindow();"));
  });
});

describe("the core alone: no plugin runtime (minimal-core 6b)", () => {
  /** What the tools side and the CLI still use of the plugin files, next to broker/. */
  const SHARED = ["plugin-exec", "plugin-fetch", "plugin-fixture-files", "plugin-protocol"];

  it("the only plugin-named files left in main are the tools side's and the CLI's", async () => {
    const named = (await fs.readdir(main, { recursive: true })).filter((f) => /(^|\/)plugins?(-[a-z-]+)?\.ts$/.test(f));
    expect(named.sort()).toEqual([...SHARED, "plugin-cli"].map((n) => `${n}.ts`).sort());
  });

  it("no core file outside the plugin files imports plugins.ts or a plugin runtime module", async () => {
    const files = (await fs.readdir(main, { recursive: true })).filter((f) => f.endsWith(".ts") && !/^plugins?(-[a-z-]+)?\.ts$/.test(f));
    const found: string[] = [];
    for (const f of files) {
      const text = await fs.readFile(path.join(main, f), "utf8");
      for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']\.[^"']*\/(plugins?(?:-[a-z-]+)?)["']/g)) {
        if (!SHARED.includes(m[1]!)) found.push(`${f}:${m[1]}`);
      }
    }
    expect(found.sort()).toEqual([]);
  });
});
