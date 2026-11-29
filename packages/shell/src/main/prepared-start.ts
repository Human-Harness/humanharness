import type { Tier } from "@humanharness/harness-sdk";

/**
 * Where a prepared task's text came from, as tasks.json, its turns and its commits keep it: a plugin
 * (`Plugin: <id>`, plugins spec §5.3) or a mod (`ctx.tasks.start`, `Mod: <id>`). Neither for a task the person typed.
 */
export interface Origin {
  plugin?: string;
  mod?: string;
}

/** `t`'s origin alone, with no empty key. */
export const originOf = (t: Origin): Origin => ({ ...(t.plugin ? { plugin: t.plugin } : {}), ...(t.mod ? { mod: t.mod } : {}) });

/** A plugin's prepared task, after the person pressed Start. */
export interface PreparedStart {
  prompt: string;
  display: string;
  tier: Tier;
  plugin: string;
  scope: "none" | "required";
}

/** A task the app starts with a text it was given: a plugin's prepared task, or a mod's. */
export type TaskStart = {
  prompt: string;
  /** What the chat shows for the first message. */
  display: string;
  /** The tier asked for; absent, a typed question's. */
  tier?: Tier;
  scope?: "none" | "required";
  /** Called once nothing refuses the start any more, before the open task closes. */
  taken?(): void;
} & ({ plugin: string; mod?: never } | { mod: string; plugin?: never });
