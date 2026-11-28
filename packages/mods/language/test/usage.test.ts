import { describe, expect, it } from "vitest";
import { translateRecord } from "../src/main/usage";

describe("translate turns (language spec §5 Measuring)", () => {
  const profile = { engine: "claude", tier: "light", model: "haiku", effort: "low", cap: 3 };
  it("records phase translate with the language and batch", () => {
    const r = translateRecord({ engine: "claude", language: "es", batch: 2, profile, ok: true, usage: { inputTokens: 5, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 } }, "2026-10-28T10:00:00.000Z");
    expect(r).toMatchObject({ at: "2026-10-28T10:00:00.000Z", engine: "claude", phase: "translate", language: "es", batch: 2, ok: true, tier: "light", model: "haiku" });
    expect(r.usage).toMatchObject({ inputTokens: 5 });
    expect(translateRecord({ engine: "claude", language: "es", batch: 1, profile, ok: false })).not.toHaveProperty("usage");
  });

  it("keeps the usage log's field order, with no model when the profile has none", () => {
    const { model: _model, ...noModel } = profile;
    const r = translateRecord({ engine: "claude", language: "es", batch: 1, profile: noModel, ok: true, limits: [] }, "x");
    expect(Object.keys(r)).toEqual(["at", "engine", "phase", "language", "batch", "tier", "effort", "cap", "ok", "limits"]);
  });
});
