import type { ConnectionResult } from "@humanharness/protocol";
import type { ConnectionsController } from "./connections";

/** Settings › Connections (tools spec §9): the mod's own ipc names. The push is the controller's `changed`. */
export const CONNECTIONS_CALLS = ["get", "set", "delete"] as const;
/** Test connection (slice 2): registered only when a connect step names a test (D0). */
export const CONNECTIONS_TEST_CALL = "test";

type Handle = (name: (typeof CONNECTIONS_CALLS)[number] | typeof CONNECTIONS_TEST_CALL, fn: (...args: never[]) => unknown) => void;

/** A declared key's id (the manifest's pattern); the controller checks it is declared. */
const ID = /^[a-z][a-z0-9_-]{0,39}$/;
/** Generous: the store trims and caps at SECRET_MAX; this only keeps a huge string out of main's work. */
const VALUE_MAX = 8192 * 4;
const INVALID: ConnectionResult = { ok: false, message: "Invalid request" };
const WRONG: ConnectionResult = { ok: false, message: "Something went wrong" };

/**
 * Registered only when the harness declares secrets (D0), as the mod's own names, which only the app's page reaches.
 * Malformed requests are refused before the controller; a failure answers a fixed refusal, never its error.
 */
export function registerConnectionsIpc(
  handle: Handle,
  ctl: Pick<ConnectionsController, "view" | "set" | "delete"> & Partial<Pick<ConnectionsController, "testable" | "test">>,
): void {
  handle("get", () => ctl.view().catch(() => null));
  handle("set", (id: unknown, value: unknown) =>
    typeof id !== "string" || !ID.test(id) || typeof value !== "string" || value.length > VALUE_MAX ? INVALID : ctl.set(id, value).catch(() => WRONG),
  );
  handle("delete", (id: unknown) => (typeof id !== "string" || !ID.test(id) ? INVALID : ctl.delete(id).catch(() => WRONG)));
  const test = ctl.testable ? ctl.test?.bind(ctl) : undefined;
  if (test) handle(CONNECTIONS_TEST_CALL, (id: unknown) => (typeof id !== "string" || !ID.test(id) ? INVALID : test(id).catch(() => WRONG)));
}
