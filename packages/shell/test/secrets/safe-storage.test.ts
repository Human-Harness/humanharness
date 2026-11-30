import { describe, expect, it } from "vitest";
import { safeStorageCrypto } from "../../src/main/secrets/safe-storage";

describe("safeStorageCrypto", () => {
  const storage = (available: boolean, backend?: string | (() => string)) => ({
    isEncryptionAvailable: () => available,
    encryptString: (t: string) => Buffer.from(t),
    decryptString: (b: Buffer) => b.toString(),
    getSelectedStorageBackend: () => (typeof backend === "function" ? backend() : (backend ?? "unknown")),
  });

  it("is available only when the OS can encrypt, and on Linux never with the plain-text backend", () => {
    expect(safeStorageCrypto(storage(true) as never, "darwin").available()).toBe(true);
    expect(safeStorageCrypto(storage(false) as never, "darwin").available()).toBe(false);
    expect(safeStorageCrypto(storage(true, "basic_text") as never, "linux").available()).toBe(false);
    expect(safeStorageCrypto(storage(true, "gnome_libsecret") as never, "linux").available()).toBe(true);
    const throws = () => {
      throw new Error("not ready");
    };
    expect(safeStorageCrypto(storage(true, throws) as never, "linux").available()).toBe(false);
  });
});
