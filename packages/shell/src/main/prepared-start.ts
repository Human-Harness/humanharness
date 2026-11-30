import type { Tier } from "@humanharness/harness-sdk";

/**
 * Where a prepared task's text came from, as tasks.json, its turns and its commits keep it: a mod (`ctx.tasks.start`,
 * `Mod: <id>`). Absent for a task the person typed.
 */
export interface Origin {
  mod?: string;
}

/** `t`'s origin alone, with no empty key. */
export const originOf = (t: Origin): Origin => (t.mod ? { mod: t.mod } : {});

/** A plugin's prepared task: only plugin-ipc.ts and plugins.ts name it, until `shell-delete`. */
export interface PreparedStart {
  prompt: string;
  display: string;
  tier: Tier;
  plugin: string;
  scope: "none" | "required";
}

/** A task the app starts with a text a mod gave it. */
export interface TaskStart {
  mod: string;
  prompt: string;
  /** What the chat shows for the first message. */
  display: string;
  /** The tier asked for; absent, a typed question's. */
  tier?: Tier;
  scope?: "none" | "required";
  /** Called once nothing refuses the start any more, before the open task closes. */
  taken?(): void;
}
