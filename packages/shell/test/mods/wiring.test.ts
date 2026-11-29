import { describe, expect, it } from "vitest";
import type { CoreTaskServer } from "@humanharness/mod-sdk/core";
import { needsHost, toTurnEnd, withModTaskServer } from "../../src/main/mods/wiring";

describe("mods wiring", () => {
  it("builds no host with nothing declared, nothing local, and no core mod (D0)", () => {
    expect(needsHost({ declared: undefined, local: [], coreIds: [] })).toBe(false);
    expect(needsHost({ declared: { echo: {} }, local: [], coreIds: [] })).toBe(true);
    expect(needsHost({ declared: undefined, local: ["/x"], coreIds: [] })).toBe(true);
    expect(needsHost({ declared: undefined, local: [], coreIds: ["sidekick", "history-view"] })).toBe(true);
  });
  it("passes a TurnEnd through without the kind", () => {
    const end = { task: { id: "t", scope: "main" }, kind: "run" as const, ok: true, prompt: "p", reply: "r", fromBlock: false, modeSwitch: false };
    expect(toTurnEnd(end)).toEqual({ task: { id: "t", scope: "main" }, ok: true, prompt: "p", reply: "r", fromBlock: false, modeSwitch: false });
  });

  it("a tools server's requests reach the provider of the mod running now, not the one the runtime was built with", async () => {
    const server = (answer: string): CoreTaskServer => ({ catalogue: "/catalogue.json", entry: "/server.js", request: async (_r, slot) => `${answer}:${slot.key}` });
    const providing = (s: CoreTaskServer | undefined) => ({ taskServer: async () => s });
    let host: ReturnType<typeof providing> | null = providing(server("first"));
    const { tools } = await withModTaskServer(() => host);
    expect(tools).toMatchObject({ catalogue: "/catalogue.json", entry: "/server.js" });
    const ask = () => tools!.request({}, { key: "main" });
    expect(await ask()).toBe("first:main");
    // The host built again (a local mod added or removed).
    host = providing(server("rebuilt"));
    expect(await ask()).toBe("rebuilt:main");
    // The mod off, then no host for a moment.
    host = providing(undefined);
    await expect(ask()).rejects.toThrow("Tools are off");
    host = null;
    await expect(ask()).rejects.toThrow("Tools are off");
    // Switched on again within a host.
    host = providing(server("reloaded"));
    expect(await ask()).toBe("reloaded:main");
  });

  it("with no host or no provider, the options get no tools server (D0)", async () => {
    expect(await withModTaskServer(() => null)).toEqual({});
    expect(await withModTaskServer(() => ({ taskServer: async () => undefined }))).toEqual({});
  });
});
