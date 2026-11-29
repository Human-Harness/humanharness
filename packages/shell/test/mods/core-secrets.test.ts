// A core mod's `ctx.app.secrets` (mods step 6a, job api-agent): the harness's own keys in the app's one store.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { MainCtx } from "@humanharness/mod-sdk";
import type { CoreMainCtx } from "@humanharness/mod-sdk/core";
import { type CoreAppParts, coreAppFor } from "../../src/main/mods/core-app";
import { ModHost } from "../../src/main/mods/host";
import { SecretStore } from "../../src/main/secrets/secret-store";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hh-keys-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const crypto = { available: () => true, encrypt: (t: string) => Buffer.from(`x${t}`), decrypt: (b: Buffer) => b.toString().slice(1) };
const NO_KEY = "This harness declares no such key";

function appStore() {
  const dir = fs.mkdtempSync(path.join(root, "s-"));
  return new SecretStore(dir, crypto);
}

async function mod(secrets: CoreAppParts["secrets"], core = true) {
  const h = new ModHost({
    config: { load: async () => undefined, saveFailed: vi.fn(async () => {}) },
    services: () => ({}),
    notice: vi.fn(),
    changed: vi.fn(),
    coreApp: (id) => coreAppFor({ harness: { name: "Demo" }, ...(secrets ? { secrets } : {}) } as unknown as CoreAppParts, id),
  });
  await h.start([]);
  let ctx!: MainCtx<unknown>;
  h.registerForTest("keys", "keys", (c) => void (ctx = c), { core });
  return ctx as CoreMainCtx<unknown>;
}

describe("ctx.app.secrets", () => {
  it("sets, reads and deletes a declared key in the app's store", async () => {
    const store = appStore();
    const { app } = await mod({ declared: ["api", "other"], store: () => store });
    expect(await app.secrets.has("api")).toBe(false);
    expect(await app.secrets.set("api", "value-123456")).toEqual({ ok: true });
    expect(await app.secrets.has("api")).toBe(true);
    expect(await app.secrets.values(["api", "other"])).toEqual({ api: "value-123456" });
    // The one store: what Settings › Connections and the plugins read.
    expect(await store.storedHarness()).toEqual(["api"]);
    expect(await app.secrets.delete("api")).toEqual({ ok: true });
    expect(await app.secrets.has("api")).toBe(false);
    expect(await app.secrets.values(["api"])).toEqual({});
  });

  it("answers the store's own refusal of a value", async () => {
    const { app } = await mod({ declared: ["api"], store: () => appStore() });
    expect((await app.secrets.set("api", "x")).ok).toBe(false);
  });

  it("refuses an undeclared id, without reaching the store", async () => {
    const store = vi.fn(() => appStore());
    const { app } = await mod({ declared: ["api"], store });
    await expect(app.secrets.has("nope")).rejects.toThrow(NO_KEY);
    expect(await app.secrets.set("nope", "value-123456")).toEqual({ ok: false, message: NO_KEY });
    expect(await app.secrets.delete("__proto__")).toEqual({ ok: false, message: NO_KEY });
    await expect(app.secrets.values(["api", "nope"])).rejects.toThrow(NO_KEY);
    expect(store).not.toHaveBeenCalled();
  });

  it("with no secrets declared, no store is built (D0)", async () => {
    const store = vi.fn(() => appStore());
    const { app } = await mod({ declared: [], store });
    expect(await app.secrets.set("api", "value-123456")).toEqual({ ok: false, message: NO_KEY });
    await expect(app.secrets.has("api")).rejects.toThrow(NO_KEY);
    expect(await app.secrets.values([])).toEqual({});
    expect(store).not.toHaveBeenCalled();
    // An app that passes no key parts at all is the same.
    const bare = await mod(undefined);
    await expect(bare.app.secrets.has("api")).rejects.toThrow(NO_KEY);
  });

  it("is a core mod's alone: another mod has no app, so no key store", async () => {
    const store = vi.fn(() => appStore());
    const ctx = await mod({ declared: ["api"], store }, false);
    expect("app" in ctx).toBe(false);
    expect("secrets" in ctx).toBe(false);
    expect(store).not.toHaveBeenCalled();
  });
});
