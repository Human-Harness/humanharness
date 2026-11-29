import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defineHarness, hasBackend, hasSecrets, hasTools, loadHarness } from "../src";

const base = {
  id: "t", name: "T", core: "^0.1.0", engines: ["claude"], folder: { suggested: "Documents/T" }, instructions: "./AGENTS.md",
  permissions: { edit: "folder" as const, exec: false, web: true }, blocks: {}, author: "x",
};
const action = { label: "Study", prompt: "./prompts/study.md", cost: "light" as const };
const keys = [{ id: "jira", label: "Jira API token" }];
const tools = { "due-today": "./tools/due-today.ts" };
const declared = { tools, secrets: { keys }, backend: { entry: "./backend/index.ts" } };

/** The issues of a refused manifest, as "<path>: <message>" lines. */
const refusal = (manifest: unknown): string => {
  try {
    defineHarness(manifest as never);
  } catch (e) {
    return (e as { issues: { path: PropertyKey[]; message: string }[] }).issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
  }
  return "";
};

describe("tools, secrets and backend are core mods' keys", () => {
  it("D0: none of the three without its mod", () => {
    const h = defineHarness(base);
    for (const key of ["tools", "secrets", "backend"]) expect(key in h).toBe(false);
  });

  it("fills tools, secrets and backend from mods.<id>", () => {
    const h = defineHarness({ ...base, mods: declared });
    expect(h.tools).toEqual(tools);
    expect(h.secrets).toEqual(keys);
    expect(h.backend).toBe("./backend/index.ts");
    expect(h.mods).toEqual(declared);
    expect([hasTools(h), hasSecrets(h), hasBackend(h)]).toEqual([true, true, true]);
  });

  it("mods.tools: {} is declared with no tools", () => {
    const h = defineHarness({ ...base, mods: { tools: {} } });
    expect(h.tools).toEqual({});
    expect(hasTools(h)).toBe(false);
  });

  it.each([
    ["tools", tools, "tools: Tools are a mod's: move the top-level `tools` key to `mods.tools`"],
    ["secrets", keys, "secrets: Secrets are a mod's: move the top-level `secrets` key to `mods.secrets.keys`"],
    ["backend", "./backend/index.ts", "backend: The backend is a mod's: move the top-level `backend` key to `mods.backend.entry`"],
  ])("refuses a top-level %s key, naming its new place", (key, value, line) => {
    expect(refusal({ ...base, [key]: value })).toContain(line);
    // Also beside the mod's own key, even with the same value.
    expect(refusal({ ...base, mods: declared, [key]: value })).toContain(line);
  });

  it("refuses an old key added to a parsed manifest", () => {
    const h = defineHarness(base);
    expect(refusal({ ...h, tools })).toContain("move the top-level `tools` key");
  });

  it("a parsed manifest parses again, as loadHarness does with defineHarness's result", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-feature-mods-"));
    const file = path.join(dir, "harness.config.mjs");
    fs.writeFileSync(file, "export default globalThis.__hhParsed;");
    const g = globalThis as { __hhParsed?: unknown };
    g.__hhParsed = defineHarness({ ...base, mods: declared });
    try {
      const h = await loadHarness(file);
      expect(h.tools).toEqual(tools);
      expect(h.secrets).toEqual(keys);
      expect(h.backend).toBe("./backend/index.ts");
    } finally {
      delete g.__hhParsed;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ["a tool path that isn't relative", { tools: { a: "/abs/a.ts" } }, "mods.tools.a: "],
    ["secrets without keys", { secrets: {} }, "mods.secrets.keys: "],
    ["an empty list of keys", { secrets: { keys: [] } }, "mods.secrets.keys: "],
    ["an unknown field of secrets", { secrets: { keys, extra: 1 } }, "mods.secrets: "],
    ["a backend without an entry", { backend: {} }, "mods.backend.entry: "],
    ["an entry that isn't a script", { backend: { entry: "./b.json" } }, "mods.backend.entry: backend is a relative path"],
    ["an unknown field of backend", { backend: { entry: "./b.ts", extra: 1 } }, "mods.backend: "],
  ])("checks the mod's config: %s", (_name, mods, line) => {
    expect(refusal({ ...base, mods })).toContain(line);
  });

  it("a tool id's clash is reported under mods.tools", () => {
    expect(refusal({ ...base, actions: { study: action }, mods: { tools: { study: "./tools/a.ts" } } })).toContain('mods.tools.study: Tool id "study" clashes with an action id');
  });
});

describe("what needs an undeclared mod is refused, naming the key", () => {
  const study = (extra: Record<string, unknown>) => ({ ...base, actions: { study: { ...action, ...extra } } });

  it.each([
    ["pre", study({ pre: [{ tool: "due-today" }] }), "actions.study.pre: pre runs the harness's tools: declare them in mods.tools"],
    ["preTokens", study({ preTokens: 1000 }), "actions.study.preTokens: preTokens caps the data pre prepares: declare the tools in mods.tools"],
    ["expects", study({ phases: [{ id: "main", label: "Main", expects: ["due-today"] }] }), "actions.study.phases.0.expects: expects names the harness's tools: declare them in mods.tools"],
    ["recipe steps", { ...base, jobs: { nightly: { label: "Nightly", on: { manual: true }, steps: [{ tool: "due-today" }] } } }, "jobs.nightly.steps: a recipe's steps run the harness's tools: declare them in mods.tools"],
    ["a connect step", { ...base, setup: [{ id: "c", kind: "connect", label: "Connect", secrets: ["jira"] }] }, "declare secrets in mods.secrets"],
    ["a connect step's test", { ...base, mods: { secrets: { keys } }, setup: [{ id: "c", kind: "connect", label: "Connect", secrets: ["jira"], test: "due-today" }] }, "setup.0.test: a connect step's test runs a tool: declare it in mods.tools"],
  ])("refuses %s", (_name, manifest, line) => {
    expect(refusal(manifest)).toContain(line);
  });
});
