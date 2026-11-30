import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

// The app's own page frames nothing (`frame-src 'none'`: without the directive frames would fall back to 'self').
// Minimal-core 0b2: scripts may also come from hh-mod: (a mod's built ui, served only for an on, non-core mod), and
// nothing else is new.
it("the app's CSP is the old one plus script-src hh-mod:, frames nothing, and nothing else", () => {
  const html = readFileSync(path.join(__dirname, "../src/renderer/index.html"), "utf8");
  const metas = [...html.matchAll(/http-equiv="Content-Security-Policy" content="([^"]+)"/g)].map((m) => m[1]);
  expect(metas).toEqual(["default-src 'self'; script-src 'self' hh-mod:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src 'none'"]);
});
