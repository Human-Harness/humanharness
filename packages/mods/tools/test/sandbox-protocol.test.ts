import { describe, expect, it } from "vitest";
import { SANDBOX_CSP, tooDeep } from "../src/sandbox-protocol";
import { expectFast } from "../../../../test/support/timing";

describe("the sandbox's policy and payload depth (B2)", () => {
  it("the CSP allows no network, no frames, no workers", () => {
    expect(SANDBOX_CSP).toBe("default-src 'none'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  });

  it("counts nesting in one fast pass over the text; brackets inside strings don't count", () => {
    const nest = (n: number) => `${"[".repeat(n)}${"]".repeat(n)}`;
    expect(tooDeep(nest(41), 40)).toBe(true);
    expect(tooDeep(nest(40), 40)).toBe(false);
    expect(tooDeep(JSON.stringify(["[".repeat(100), '"{{{']), 40)).toBe(false);
    const deep = "[".repeat(5_000_000) + "]".repeat(5_000_000);
    expectFast(() => expect(tooDeep(deep, 40)).toBe(true), 2500);
  });
});
