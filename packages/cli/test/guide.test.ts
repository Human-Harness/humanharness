import path from "node:path";
import { describe, expect, it } from "vitest";
import { agentsFile, guideSection, skillFile } from "../src/guide";
import { HARNESS_SECTIONS } from "../src/harness-md";
import { HARNESS_TOOLS } from "../src/mcp/tool-names";
import { CORE, read } from "./helpers";

const guide = read(path.join(CORE, "packages", "cli", "guide"), "new-harness.md");
const PHASES = ["Task", "Decisions", "Compose", "Flow", "Mechanical work", "Context", "Models", "Permissions and engines", "Identity", "Verify"];

/** Each `## Phase N — Name` with its body (up to the next `## `). */
function phases(text: string): { n: number; name: string; body: string }[] {
  const parts = text.split(/^## /m).slice(1);
  return parts.flatMap((p) => {
    const m = /^Phase (\d+) — (.+)\n([\s\S]*)$/.exec(p);
    return m ? [{ n: Number(m[1]), name: m[2].trim(), body: m[3] }] : [];
  });
}

describe("the /new-harness guide", () => {
  it("runs the ten phases in order", () => {
    expect(phases(guide).map((p) => [p.n, p.name])).toEqual(PHASES.map((name, i) => [i + 1, name]));
  });

  it("names, in every phase, the HARNESS.md sections it fills", () => {
    for (const p of phases(guide)) {
      const fills = /^Fills: HARNESS\.md → (.+)$/m.exec(p.body);
      expect(fills, `phase ${p.n} has no "Fills:" line`).not.toBeNull();
      for (const section of fills![1].split(", ")) expect(HARNESS_SECTIONS as readonly string[]).toContain(section);
    }
  });

  it("asks about scopes and data in the Context phase", () => {
    const context = phases(guide).find((p) => p.name === "Context")!;
    for (const word of ["`scopes`", '`scope: "none"`', "`data`", "`agent`", "`context`", "`rules`"]) expect(context.body).toContain(word);
  });

  it("asks about settings in the Context phase", () => {
    const context = phases(guide).find((p) => p.name === "Context")!;
    for (const word of ["`settings`", "`default`", "`control`", "{{value}}", "{{value:label}}", "`onlyWhenChanged: true`", "--set name=value"]) expect(context.body).toContain(word);
  });

  it("asks about task modes in the Flow phase", () => {
    const flow = phases(guide).find((p) => p.name === "Flow")!;
    for (const word of ["`modes`", "`defaultMode`", "`recommend`", "`ask`", "`minTier`", "`recommend_mode`", "--mode <id>", "docs/architecture/modes.md"]) expect(flow.body).toContain(word);
  });

  it("asks about background jobs in the Flow phase", () => {
    const flow = phases(guide).find((p) => p.name === "Flow")!;
    for (const word of ["`jobs`", "`afterTask`", "`every`", "`dailyTokens`", "`job_result`", '`tier: "light"`', '`permissions: { edit: "none" }`', "docs/architecture/jobs.md"]) {
      expect(flow.body).toContain(word);
    }
  });

  it("states the compliance rules and the check loop", () => {
    for (const dir of ["~/.claude", "~/.codex", "~/.gemini"]) expect(guide).toContain(dir);
    expect(guide).toContain("Never edit files outside this repository");
    expect(guide).toContain("corepack pnpm check");
    expect(guide).toContain("<core>/harnesses/demo");
    expect(guide).toContain("<core>/docs/architecture/");
  });

  it("generates SKILL.md and the AGENTS.md section from the source, unchanged", () => {
    const skill = skillFile(guide);
    expect(skill).toMatch(/^---\nname: new-harness\ndescription: ".+"\n---\n\n/);
    expect(skill.endsWith(guide)).toBe(true);
    expect(skill.slice(skill.indexOf("\n---\n\n") + 6)).toBe(guide);
    const agents = agentsFile("my-harness", guide);
    expect(agents).toMatch(/^# my-harness\n/);
    expect(guideSection(agents)).toBe(guide);
    expect(guideSection("# x\nno guide here\n")).toBeNull();
    expect(guideSection(agents.replace(/\n/g, "\r\n"))).toBe(guide);
  });

  it("composes from the catalog between Decisions and Flow, naming every harness-mode tool", () => {
    const all = phases(guide);
    const i = all.findIndex((p) => p.name === "Compose");
    expect(all[i - 1].name).toBe("Decisions");
    expect(all[i + 1].name).toBe("Flow");
    const compose = all[i].body;
    for (const tool of HARNESS_TOOLS) expect(compose, tool).toContain(`\`${tool}\``);
    // Read the catalog first, then pick, clone or make, declare in the manifest, check.
    const order = ["**Read the catalog.**", "**Pick.**", "**Clone and adapt.**", "**Make what is missing.**", "**Declare.**", "**Check.**"].map((w) => compose.indexOf(w));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(compose).toContain("humanharness mcp --harness");
    expect(compose).toContain("<core>/docs/architecture/mods.md");
    expect(compose).toMatch(/No tool writes the manifest/);
    expect(compose).toMatch(/Decision log/);
    expect(compose).toContain("reused core `home` as is");
    expect(compose).toContain("one question at a time");
  });

  it("asks the developer before running a real task, since it uses their plan", () => {
    const verify = phases(guide).find((p) => p.name === "Verify")!;
    expect(verify.body).toMatch(/ask the developer/i);
  });
});

describe("the harness guide helpers (D0)", () => {
  // A pinned output: any change here changes every harness `init` writes.
  const g = "# G\n\nBody line.\n";
  it("write the skill file byte for byte as before", () => {
    expect(skillFile(g)).toBe(
      '---\nname: new-harness\ndescription: "Guides the creation of this Human Harness harness one question at a time (task, decisions, flow, context, models, permissions, identity), records each decision in HARNESS.md and writes the code. Use when the developer runs /new-harness or asks to create, shape or change this harness."\n---\n\n# G\n\nBody line.\n',
    );
  });
  it("write AGENTS.md and read the section back byte for byte as before", () => {
    const head = "# h\n\nThis repository is a Human Harness harness. Its decisions live in `HARNESS.md`.\n\nWhen the developer types /new-harness or asks to create, shape or change this harness, follow the guide below.\n\n";
    expect(agentsFile("h", g)).toBe(`${head}<!-- humanharness:guide:start -->\n# G\n\nBody line.\n<!-- humanharness:guide:end -->\n`);
    expect(agentsFile("h", "no newline")).toBe(`${head}<!-- humanharness:guide:start -->\nno newline\n<!-- humanharness:guide:end -->\n`);
    expect(guideSection(agentsFile("h", g))).toBe(g);
  });
});
