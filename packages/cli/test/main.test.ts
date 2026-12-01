import { describe, expect, it } from "vitest";
import { USAGE, exitsWhenDone, main } from "../src/main";
import * as sdk from "../src/sdk";
import { memoryIo } from "./helpers";

describe("humanharness", () => {
  it("prints its usage with no command", async () => {
    const m = memoryIo(process.cwd());
    expect(await main([], m.io)).toBe(0);
    expect(m.out()).toBe(USAGE);
    expect(USAGE).toContain("humanharness <command>");
  });

  it("refuses an unknown command with exit code 2", async () => {
    const m = memoryIo(process.cwd());
    expect(await main(["deploy"], m.io)).toBe(2);
    expect(m.err()).toContain("Unknown command: deploy");
  });

  it("keeps every harness line of its usage and adds only build, measure and package (D0)", () => {
    const before = [
      "Usage: humanharness <command>",
      "",
      "Commands:",
      "  init <dir> [--core <path>] [--id <id>] [--skip-install]",
      "                                           Create a harness repo from the template and install the guide",
      "  check [--json]                           Validate the harness in the current folder",
      "  run <action> [--engine claude|codex|opencode] [--tier light|standard|deep] [--folder <dir>] [--language <tag>] [--record [--force]]",
      "                                           Run one task against a real engine in the terminal",
      "  dev [--engine <id>] [--mock [--keep]] [--build <dir>] [--safe]",
      "                                           Check the harness, then open the app with it (--mock: replay mock/, no AI;",
      "                                           --safe: the home folder's mods off and its layout pick cleared)",
      "",
      "check, run and dev take --harness <dir> to work on another folder than the current one.",
      "",
    ];
    const lines = USAGE.split("\n");
    expect(lines.filter((l) => !/^ {2}(build|measure|package|tool|mod|layout|status|shot|mcp)\b/.test(l) && !l.startsWith("mod clone, layout clone"))).toEqual(before);
    expect(lines.filter((l) => /^ {2}build\b/.test(l))).toEqual(["  build [--harness <dir>]                  Bundle the harness's tools into dist/ (tools.json)"]);
  });

  it.each([[["plugin"]], [["plugin", "--help"]], [["plugin", "build"]]])("%j prints Unknown command with a usage that names mod", async (argv) => {
    const m = memoryIo(process.cwd());
    expect(await main(argv, m.io)).toBe(2);
    expect(m.err()).toBe(`Unknown command: plugin\n\n${USAGE}`);
    expect(m.err()).toMatch(/^ {2}mod check <folder>/m);
    expect(m.err()).not.toMatch(/plugin <command>|humanharness plugin/);
  });

  it("gives a harness repo the SDK through @humanharness/cli/sdk", () => {
    expect(typeof sdk.defineHarness).toBe("function");
    expect(typeof sdk.defineBlock).toBe("function");
    expect(typeof sdk.z.object).toBe("function");
  });
});

describe("exitsWhenDone", () => {
  it("is true only for the commands that run a harness's or a mod's code in this process", () => {
    expect(exitsWhenDone(["tool", "test"])).toBe(true);
    expect(exitsWhenDone(["tool", "run", "x"])).toBe(true);
    expect(exitsWhenDone(["mod", "check", "mods/x"])).toBe(true);
    for (const argv of [["mod", "clone", "x"], ["tool", "--help"], ["plugin", "test"], ["dev"], ["run", "x"], []]) expect(exitsWhenDone(argv), argv.join(" ")).toBe(false);
  });
});
