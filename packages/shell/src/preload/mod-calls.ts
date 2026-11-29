import type { invoke as ipcInvoke } from "./ipc";

/** A rejected invoke's own message: without Electron's "Error invoking remote method" wrapper. */
export function mainMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, "");
}

/** Whether `message` is main's refusal of mod `id`'s `name` when nothing of it answers: it is off, not there, or on without the name. */
export const modIsOff = (message: string, id: string, name: string): boolean =>
  [`Mod "${id}" is off`, `No mod "${id}"`, `Mod "${id}" has no channel "${name}"`].includes(message);

/** A call of core mod `id`'s own name, its arguments as one list (main checks them). */
export const callMod = (invoke: typeof ipcInvoke, id: string, name: string, args: unknown[]): Promise<unknown> => invoke("hh:modCall", id, name, args);
