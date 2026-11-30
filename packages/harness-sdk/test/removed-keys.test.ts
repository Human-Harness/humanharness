import { describe, expect, it } from "vitest";
import { defineHarness } from "../src";

const base = {
  id: "t", name: "T", core: "^0.1.0", engines: ["claude"], folder: { suggested: "Documents/T" }, instructions: "./AGENTS.md",
  permissions: { edit: "folder" as const, exec: false, web: true }, blocks: {}, author: "x",
};
const message = (key: string) => `${key}: \`${key}\` is no longer a manifest key: plugins were replaced by mods. Ship a mod under mods/ and turn it on in \`mods\``;

/** The issues of a refused manifest, as "<path>: <message>" lines. */
const refusal = (manifest: unknown): string[] => {
  try {
    defineHarness(manifest as never);
  } catch (e) {
    return (e as { issues: { path: PropertyKey[]; message: string }[] }).issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  }
  return [];
};

describe("the removed plugin keys are refused by name", () => {
  it.each([
    ["plugins", { allowUser: true }],
    ["slots", { board: { label: "Board" } }],
  ])("%s", (key, value) => {
    expect(refusal({ ...base, [key]: value })).toEqual([message(key)]);
  });

  it("refuses an empty or false value too", () => {
    expect(refusal({ ...base, plugins: [] })).toEqual([message("plugins")]);
    expect(refusal({ ...base, slots: false })).toEqual([message("slots")]);
  });

  it("names both keys when both are there", () => {
    expect(refusal({ ...base, plugins: {}, slots: {} })).toEqual([message("plugins"), message("slots")]);
  });

  it("a manifest without them parses and carries neither", () => {
    const h = defineHarness(base);
    expect(["plugins" in h, "slots" in h]).toEqual([false, false]);
  });
});
