import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { checkHarness } from "../src/check";
import { initHarness } from "../src/init";
import { CORE, replaceIn, tempRoot } from "./helpers";

// Not about mods: the template's untouched sample mod passes without a real build (stub-mod-check.ts).
vi.mock("../src/kit/check", async (real) => (await import("./stub-mod-check")).withStub(await real<typeof import("../src/kit/check")>()));

// Not about the build: the tools build once per distinct set of tool sources, not once per test (cached-tool-build.ts).
vi.mock("../src/tool-build", async (real) => (await import("./cached-tool-build")).withCache(await real<typeof import("../src/tool-build")>()));

const { root, cleanup } = tempRoot("hh-check-removed-keys-");
afterAll(cleanup);

describe("check: the removed plugin keys", () => {
  it("reports each one as a schema error that names it and mods", async () => {
    const dir = path.join(root, "h");
    await initHarness({ dir, core: CORE, install: false });
    const after = '  questions: { tier: "light" },';
    replaceIn(dir, "harness.config.ts", after, `${after}\n  plugins: {},\n  slots: {},`);
    const errors = (await checkHarness(dir)).findings.filter((f) => f.severity === "error");
    expect(errors.map((f) => [f.rule, f.message])).toEqual(
      ["plugins", "slots"].map((key) => ["schema", `${key}: \`${key}\` is no longer a manifest key: plugins were replaced by mods. Ship a mod under mods/ and turn it on in \`mods\``]),
    );
  });
});
