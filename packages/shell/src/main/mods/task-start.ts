import type { MainCtx } from "@humanharness/mod-sdk";
import type { TaskManager } from "../task-manager";
import { QUESTION_MAX } from "../task-store";

/** What a mod asks for (`ctx.tasks.start`). */
export type ModTask = Parameters<NonNullable<MainCtx<unknown>["tasks"]["start"]>>[0];

/** How long a task's title may be: it is what the chat shows for the first message. */
export const TITLE_MAX = 200;

const TIERS: readonly unknown[] = ["light", "standard", "deep"];
const refuse = (why: string) => new Error(`ctx.tasks.start: ${why}`);
const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

/** `task` with only its known fields, each checked: a mod's JavaScript may pass anything. */
function checked(task: unknown): ModTask {
  const { title, prompt, tier } = (typeof task === "object" && task !== null ? task : {}) as Partial<Record<keyof ModTask, unknown>>;
  if (!text(title) || title.length > TITLE_MAX) throw refuse(`the title is a text of 1 to ${TITLE_MAX} characters`);
  if (!text(prompt)) throw refuse("the prompt is a text, not empty");
  // Refused, never cut: tasks.json keeps a question up to this, and a resumed task gets it back.
  if (prompt.length > QUESTION_MAX) throw refuse(`The prompt is too long: at most ${QUESTION_MAX} characters`);
  if (tier !== undefined && !TIERS.includes(tier)) throw refuse("the tier is light, standard or deep");
  return { title, prompt, ...(tier !== undefined ? { tier: tier as ModTask["tier"] } : {}) };
}

export interface ModTaskStartDeps {
  /** The app's task manager (or board). */
  tasks(): Pick<TaskManager, "startPrepared">;
  /** Why no task may start now (the app is closing, or holds turns), or null. */
  blocked(): string | null;
  /** A failure after the app took the task: the mod no longer hears about it. */
  log(mod: string, err: unknown): void;
}

/**
 * A mod's `ctx.tasks.start`: a free question with that exact prompt, whose commits carry `Mod: <id>`; the open task
 * closes first. It resolves once the app has taken the task, with every refusal checked, not when the turns end: a
 * mod's call from its ui has a time limit, and closing the open task runs a turn of its own.
 */
export function modTaskStart(d: ModTaskStartDeps): (mod: string, task: ModTask) => Promise<void> {
  return async (mod, task) => {
    const { title, prompt, tier } = checked(task);
    const why = d.blocked();
    if (why) throw new Error(why);
    await new Promise<void>((resolve, reject) => {
      let taken = false;
      d.tasks()
        .startPrepared({ prompt, display: title, ...(tier ? { tier } : {}), mod, taken: () => ((taken = true), resolve()) })
        .then(resolve, (err: unknown) => (taken ? d.log(mod, err) : reject(err)));
    });
  };
}
