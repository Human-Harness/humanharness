import { AsyncLocalStorage } from "node:async_hooks";
import os from "node:os";
import type { LoadedHarness } from "@humanharness/harness-sdk";
import type { CoreAttention, CoreHarnessCode, CoreToolDataCall } from "@humanharness/mod-sdk/core";
import type { Event, ToolCallView } from "@humanharness/runtime";
import { APP_SCOPE, type HistoryTrailer, MAIN_SCOPE } from "@humanharness/workspace";
import { Broker } from "../broker/broker";
import * as brokerChecks from "../broker/broker-checks";
import { approxTokens } from "../context-record";
import { type ToolDataCall, toolDataRequests } from "../data-requests";
import { loginShellPath, resolveBinary } from "../engine-command";
import type { LifecycleDeps } from "../index";
import { isPublicHost } from "../material-fetch";
import { runFile } from "../plugin-exec";
import { readFixtureFiles } from "../plugin-fixture-files";
import * as pluginProtocol from "../plugin-protocol";
import { type TestHooks, mockToolsDir } from "../test-hooks";
import { plainLine } from "../jobs/one-line";
import { expectsMissRecord, preRecord } from "../usage-log";

type Used =
  | "activeScope"
  | "baseOf"
  | "commandDeps"
  | "config"
  | "currentBase"
  | "currentHistory"
  | "dataStoreFor"
  | "dataWrites"
  | "emit"
  | "host"
  | "jobsHost"
  | "ownCommits"
  | "quitting"
  | "scoped"
  | "sharedAttention"
  | "tasks"
  | "turnBlocked"
  | "turns"
  | "validConfig"
  | "workReferences";

export interface CodeSources {
  harness: LoadedHarness;
  hooks: TestHooks;
  /** Where the shell's own files for a sandbox window are. */
  shellResources: string;
  /** A development build. */
  devTools: boolean;
  /** Electron's parts a sandbox window is built with (start-up's: this file takes no Electron). */
  electron: unknown;
  /** The start-up's own parts. Read at each use (some are built later), so it is never copied. */
  d: Pick<LifecycleDeps, Used>;
}

/** What is behind `ctx.app.toolCall`, `toolData`, `withTrailer`, `attention` and `harnessCode`. */
export interface CodeParts {
  toolCall(taskId: string, view: object): void;
  toolData(request: unknown, call: CoreToolDataCall): Promise<unknown>;
  withTrailer<T>(trailer: unknown, fn: () => Promise<T>): Promise<T>;
  attention: CoreAttention;
  code: CoreHarnessCode;
}

/**
 * The task `manager` runs now with its trailer. The two are read a moment apart: a trailer of another task (the open
 * task changed in between) is never taken as this one's.
 */
export async function slotTaskOf(
  manager: { runningTask(): Promise<{ id: string; scope: string } | null>; trailerNow(): Promise<HistoryTrailer | undefined> } | undefined,
): Promise<{ id: string; scope: string; trailer?: HistoryTrailer } | null> {
  if (!manager) return null;
  const [task, trailer] = await Promise.all([manager.runningTask(), manager.trailerNow()]);
  return task ? { id: task.id, scope: task.scope, ...(trailer && trailer.task === task.id ? { trailer } : {}) } : null;
}

/** The app's parts a mod that runs the harness's own code needs, and `windowOpened`, which the start-up calls once. */
export function codeParts({ harness, hooks, shellResources, devTools, electron, d }: CodeSources): CodeParts & { windowOpened(): void } {
  let windowOpened = () => {};
  const opened = new Promise<void>((resolve) => (windowOpened = resolve));
  const data = toolDataRequests({
    store: async () => {
      const c = await d.validConfig();
      return c ? d.dataStoreFor(d.baseOf(c)) : null;
    },
    history: () => d.currentHistory(),
    board: d.ownCommits,
    blocked: () => (d.quitting ? "The app is closing" : d.turnBlocked()),
    scopeExists: async (id) => (d.scoped() ? d.activeScope(id) : id === MAIN_SCOPE),
    // A call in no scope (the UI's with none open, before a task): `_app` with scopes, `main` without.
    noScope: () => (d.scoped() ? APP_SCOPE : MAIN_SCOPE),
    serial: d.dataWrites,
  });
  const trailers = new AsyncLocalStorage<unknown>();
  // A call during the task's turn is saved on its reply (tools spec §8.2); otherwise it is only shown.
  const emitToTask = (task: string, event: Event): void => {
    if (d.host) {
      const lane = d.host.lane(task);
      if (lane && !lane.controller.addToTurn(task, event)) lane.emit(event);
      return;
    }
    if (d.turns.addToTurn(task, event)) return;
    void d.tasks.runningTask().then((t) => {
      if (t?.id === task) d.emit(event);
    });
  };
  const inbox = async (create: boolean) => {
    const base = await d.currentBase().catch(() => null);
    return base && d.sharedAttention ? d.sharedAttention.forBase(base, create) : null;
  };
  return {
    windowOpened: () => windowOpened(),
    toolCall: (task, view) => emitToTask(task, { type: "tool-call", call: view as ToolCallView }),
    toolData: (request, call) => {
      const trailer = call.trailer ?? trailers.getStore();
      return data(request, (trailer === undefined ? call : { ...call, trailer }) as ToolDataCall);
    },
    withTrailer: (trailer, fn) => trailers.run(trailer as HistoryTrailer, fn),
    attention: {
      raise: async (origin, item) => (await (await inbox(true))?.raise(origin, item)) ?? { shown: false, notify: false },
      resolve: async (origin, key) => {
        await (await inbox(false))?.resolve(origin, key);
      },
    },
    code: {
      harness,
      base: () => d.currentBase(),
      references: async () => {
        const c = await d.validConfig();
        return c ? (await d.workReferences(c, d.baseOf(c))).map((r) => ({ id: r.id, path: r.path })) : [];
      },
      scoped: () => d.scoped(),
      openScope: () => d.tasks.currentScope(),
      // Board mode: the lane whose slot asks; otherwise the open task (the `main` slot).
      slotTask: (slot) => slotTaskOf(d.host ? d.host.lane(slot)?.manager : d.tasks),
      jobRun: (slot) => d.jobsHost?.runOf(slot) ?? null,
      engine: async () => (await d.config.load()).engineId ?? "",
      mockDir: mockToolsDir(hooks),
      shellResources,
      devTools,
      electron,
      windowOpen: () => opened,
      exec: {
        resolve: async (command) => resolveBinary(command, await loginShellPath(d.commandDeps), d.commandDeps),
        run: runFile,
        env: async () => ({ PATH: await loginShellPath(d.commandDeps), HOME: os.homedir(), LANG: process.env.LANG ?? "en_US.UTF-8" }),
      },
      fetch: globalThis.fetch,
      // Public addresses only, on every hop: never this computer or its network.
      isPublicHost,
      shell: { Broker, brokerChecks, pluginProtocol, readFixtureFiles, approxTokens, plainLine, preRecord, expectsMissRecord },
    },
  };
}
