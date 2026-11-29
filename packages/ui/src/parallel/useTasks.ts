import { useCallback, useEffect, useRef, useState } from "react";
import type { HarnessClient, TasksState } from "../client";
import { type ModStart, holdModStart } from "./mod-start";

/**
 * The open tasks of a harness that declares `parallel` (spec §9.1): read once, then main's pushes. Without `enabled`
 * (plain mode, D0) it asks nothing and stays null; main would refuse every call anyway.
 */
export function useTasks(client: HarnessClient, enabled: boolean): TasksState | null {
  const [tasks, setTasks] = useState<TasksState | null>(null);
  useEffect(() => {
    if (!enabled) {
      setTasks(null);
      return;
    }
    let live = true;
    // A change that has arrived is newer than the first reply, which may have been in flight before it.
    let seen = false;
    const off = client.tasks.onChange((s) => {
      seen = true;
      if (live) setTasks(s);
    });
    client.tasks.list().then(
      (s) => {
        if (live && !seen) setTasks(s);
      },
      () => undefined,
    );
    return () => {
      live = false;
      off();
    };
  }, [client, enabled]);
  return tasks;
}

/**
 * Board mode: a count that changes whenever the chat on screen must become another task's (it keys the ChatView). It
 * moves only once main's tasks change shows the focus on a task that was already open (an inbox row, a notification
 * click in main), or when the window itself went to the start view (`toStart`, after `tasks.focus(null)` resolved). A
 * task this window has just started (its new lane takes the focus) keeps the chat, as does a focused task that ends:
 * the turn on screen goes on, as in plain mode. Null tasks (plain mode, D0): always 0.
 *
 * A task a mod started has no line in the chat on screen: with `mods` (a parallel harness whose chat is mounted), main's
 * "start" notice moves the count too, and `modStart` is how that new chat begins.
 */
export function useFocusEpoch(tasks: TasksState | null, mods?: { client: HarnessClient; on: boolean }): { epoch: number; toStart: () => void; modStart?: ModStart } {
  const [chat, setChat] = useState<{ epoch: number; modStart?: ModStart }>({ epoch: 0 });
  const next = useCallback((modStart?: ModStart) => setChat((c) => ({ epoch: c.epoch + 1, ...(modStart ? { modStart } : {}) })), []);
  /** The focus the chat shows, and the tasks open at the last change. */
  const seen = useRef<{ focus: string | null; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!tasks) return;
    const focus = tasks.tasks.find((t) => t.focused)?.id ?? null;
    const prev = seen.current;
    if (prev && focus !== null && focus !== prev.focus && prev.ids.has(focus)) next();
    // No focused task in the list: the start view, a lane whose task isn't saved yet, or one that ended. The chat stays.
    seen.current = { focus: focus ?? prev?.focus ?? null, ids: new Set(tasks.tasks.map((t) => t.id)) };
  }, [tasks, next]);
  const client = mods?.client;
  const on = mods?.on === true;
  useEffect(() => {
    if (!client || !on) return;
    let held: ReturnType<typeof holdModStart> | null = null;
    const off = client.onTaskTurn((n) => {
      if (n.kind !== "start") return;
      held?.stop();
      held = holdModStart(client, n);
      // The chat shows this task from now on: main moving the focus back to an earlier one remounts it.
      seen.current = { focus: n.task, ids: seen.current?.ids ?? new Set() };
      next(held.play);
    });
    return () => {
      off();
      held?.stop();
    };
  }, [client, on, next]);
  const toStart = useCallback(() => {
    if (seen.current) seen.current.focus = null;
    next();
  }, [next]);
  return { ...chat, toStart };
}
