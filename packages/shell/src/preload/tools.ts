import type { ToolCallResult, ToolCallView, ToolsClient, ToolsInfo } from "@humanharness/protocol";
import type { invoke as ipcInvoke, subscribe as ipcSubscribe } from "./ipc";
import { callMod, mainMessage, modIsOff } from "./mod-calls";

/**
 * `client.tools` (tools spec §5): the tools mod's own names, which it registers only for a harness with tools (D0). The
 * page names a tool and its arguments, never a caller, task or scope. When nothing of the mod answers, each call
 * answers as data; any other failure rejects.
 */
export function toolsClient(invoke: typeof ipcInvoke, subscribe: typeof ipcSubscribe): ToolsClient {
  const ask = <T>(whenOff: () => T, name: "call" | "trace", ...args: unknown[]): Promise<T> =>
    callMod(invoke, "tools", name, args).then(
      (value) => value as T,
      (err: unknown) => {
        if (modIsOff(mainMessage(err), "tools", name)) return whenOff();
        throw err;
      },
    );
  return {
    call: (id, args) => ask<ToolCallResult>(() => ({ ok: false, error: "Tools are off" }), "call", id, args),
    trace: (id) => ask<ToolCallView[]>(() => [], "trace", id),
    onChange: (listener) =>
      subscribe("hh:modPush", (p) => {
        if (p.id === "tools" && p.name === "changed") listener(p.value as ToolsInfo);
      }),
  };
}
