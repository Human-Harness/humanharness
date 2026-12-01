import type { Event, HarnessClient, TaskTurnNotice } from "../client";
import type { ChatAction } from "../state";

/**
 * How a parallel harness's new chat begins when a mod started its task (`ctx.tasks.start`): it draws main's "start"
 * notice and the events that came since, and loads nothing. A load could come after a turn that failed at once had
 * left the board. True the one time it plays; false afterwards.
 */
export type ModStart = (turn: (n: TaskTurnNotice) => void, event: (a: ChatAction) => void) => boolean;

/** Keeps the events from the "start" notice `n` on, until the new chat plays them or `stop`. */
export function holdModStart(client: HarnessClient, n: TaskTurnNotice): { play: ModStart; stop(): void } {
  const events: Event[] = [];
  const stop = client.onEvent((e) => events.push(e));
  let played = false;
  return {
    stop,
    play: (turn, event) => {
      if (played) return false;
      played = true;
      // The chat subscribes to the events in the same effect: none is lost or heard twice.
      stop();
      turn(n);
      for (const e of events) event(e.type === "done" ? { ...e, task: n.task } : e);
      return true;
    },
  };
}
