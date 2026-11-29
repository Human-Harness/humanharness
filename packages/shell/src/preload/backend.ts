import type { BackendClient, BackendState } from "@humanharness/protocol";
import type { invoke as ipcInvoke, subscribe as ipcSubscribe } from "./ipc";
import { callMod, mainMessage, modIsOff } from "./mod-calls";

const STATES: readonly unknown[] = ["stopped", "starting", "running", "failed"] satisfies BackendState[];

/**
 * `client.backend` (hatches spec §4.2): the backend mod's own names, which it registers only for a harness with
 * `backend`. A rejected call reaches the harness with main's own message (Decision 8); when nothing of the mod answers
 * (D0, or the mod is off) it says plainly that there is no backend.
 */
export function backendClient(invoke: typeof ipcInvoke, subscribe: typeof ipcSubscribe): BackendClient {
  const ask = <T>(name: "call" | "state" | "restart", ...args: unknown[]): Promise<T> =>
    callMod(invoke, "backend", name, args).then(
      (value) => value as T,
      (err: unknown) => {
        const message = mainMessage(err);
        throw new Error(modIsOff(message, "backend", name) ? "This harness has no backend" : message);
      },
    );
  /** The mod's own push `name`. */
  const pushed = (name: "event" | "state", fn: (value: unknown) => void) =>
    subscribe("hh:modPush", (p) => {
      if (p.id === "backend" && p.name === name) fn(p.value);
    });
  return {
    call: (method, params) => ask("call", method, params),
    // One subscription per listener, filtered by its event name.
    on: (event, listener) =>
      pushed("event", (m) => {
        if (typeof m === "object" && m !== null && (m as { event?: unknown }).event === event) listener((m as { data?: unknown }).data);
      }),
    state: () => ask<BackendState>("state"),
    onState: (listener) =>
      pushed("state", (s) => {
        if (STATES.includes(s)) listener(s as BackendState);
      }),
    restart: () => ask("restart").then(() => undefined),
  };
}
