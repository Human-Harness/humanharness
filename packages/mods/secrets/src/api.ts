import type { UiCtx } from "@humanharness/mod-sdk";
import type { ConnectionResult, ConnectionsView } from "@humanharness/protocol";

/** The mod's own push: the view, after a key or its last test changes. */
export const CONNECTIONS_CHANGED = "changed";

/** What the window asks of the mod's main. With the mod off: no view, and every other call is refused as data. */
export interface ConnectionsApi {
  /** Every declared key and whether it is set; null when main can't give it. */
  get(): Promise<ConnectionsView | null>;
  set(id: string, value: string): Promise<ConnectionResult>;
  delete(id: string): Promise<ConnectionResult>;
  /** Test connection: answers only for a key some connect step tests. */
  test(id: string): Promise<ConnectionResult>;
  onChange(listener: (view: ConnectionsView) => void): () => void;
}

/** Main's refusals when nothing of this mod answers: it is off, not there, or on without the name. */
const MOD_OFF = /Mod "secrets" is off|No mod "secrets"|Mod "secrets" has no channel /;

const off = (): ConnectionResult => ({ ok: false, message: "Connections are off" });

/**
 * The calls over the mod's own ipc, their arguments as given (main checks them). With the mod off each answers what
 * the window handles; any other failure rejects, and the screens say what failed.
 */
export function connectionsApi(ui: Pick<UiCtx, "call" | "on">): ConnectionsApi {
  // The call leaves at once, as the window's own client did: nothing is awaited before it.
  const ask = async <T>(whenOff: () => T, name: "get" | "set" | "delete" | "test", ...args: unknown[]): Promise<T> => {
    try {
      return (await ui.call!(name, args)) as T;
    } catch (err) {
      if (MOD_OFF.test(String(err))) return whenOff();
      throw err;
    }
  };
  return {
    get: () => ask<ConnectionsView | null>(() => null, "get"),
    set: (id, value) => ask(off, "set", id, value),
    delete: (id) => ask(off, "delete", id),
    test: (id) => ask(off, "test", id),
    onChange: (listener) => ui.on?.(CONNECTIONS_CHANGED, (v) => listener(v as ConnectionsView)) ?? (() => {}),
  };
}
