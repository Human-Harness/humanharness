import { type ActionLike, hasExpects, hasPre } from "@humanharness/harness-sdk";
import { defineMod } from "@humanharness/mod-sdk";
import type { CoreMainCtx } from "@humanharness/mod-sdk/core";
import { runFile } from "./broker/broker-exec";
import { type ShellCode, bindShellCode } from "./shell-code";
import { ToolHost, type ToolHostDeps } from "./tool-host";
import { type ToolsHarness, type ToolsHostDeps, createToolsHost, toolsService } from "./tools-host";
import { TOOLS_CHANGED, registerToolsIpc } from "./tools-ipc";

const log = (message: string, err?: unknown) => console.error(`[tools] ${message}`, err ?? "");

export default defineMod({
  id: "tools",
  main(base) {
    const ctx = base as unknown as CoreMainCtx<unknown>;
    const app = ctx.app;
    // A headless run has no app: nothing to answer. The CLI runs the tools itself.
    if (!app) return;
    // The config is the harness's tools by id. With none: no sandbox, no channel, no server.
    if (Object.keys((ctx.config ?? {}) as object).length === 0) return;
    const code = app.harnessCode();
    const harness = code.harness as unknown as ToolsHarness;
    // The core's own pieces the sandbox runs on, handed over: first.
    bindShellCode(code.shell as unknown as ShellCode);
    const sandbox = new ToolHost({ resources: code.shellResources, devTools: code.devTools, electron: code.electron as ToolHostDeps["electron"], log });
    const host = createToolsHost({
      harness,
      base: () => code.base(),
      references: () => code.references(),
      userData: app.userData,
      store: { harnessValues: (ids) => app.secrets.values(ids) },
      data: (request, call) => app.toolData(request, call),
      // The tools host keeps only PATH, HOME and LANG of the env, and sets TERM=dumb (Decision 6).
      exec: { ...(code.exec as Omit<ToolsHostDeps["exec"], "run">), run: runFile },
      fetch: code.fetch,
      // Public addresses only, on every hop: a tool never reaches this computer or its network.
      allowHost: (hostname) => code.isPublicHost(hostname),
      host: sandbox,
      openScope: () => code.openScope(),
      slotTask: (key) => code.slotTask(key) as ReturnType<ToolsHostDeps["slotTask"]>,
      jobRun: (key) => code.jobRun(key) as ReturnType<ToolsHostDeps["jobRun"]>,
      emitToTask: (task, event) => {
        if (event.type === "tool-call") app.toolCall(task, event.call);
      },
      serverEntry: app.mainEntry("tools-server"),
      changed: () => ctx.push(TOOLS_CHANGED, host.info()),
      // The app's Attention inbox; without one (a plain app) it does nothing.
      attention: async () => app.attention as unknown as Awaited<ReturnType<NonNullable<ToolsHostDeps["attention"]>>>,
      // The pre-steps' and expects' rows (tools spec §6).
      usage: (record) => app.usage.append(record as unknown as Parameters<typeof app.usage.append>[0]),
      engine: () => code.engine(),
      scoped: () => code.scoped(),
      // Mock mode replaying recordings (`dev --mock`, tools spec §12); otherwise the real transport (D0).
      ...(code.mockDir ? { mock: { dir: code.mockDir } } : {}),
      log,
    });
    // The window's arguments travel as one list. Registered here, before anything is awaited.
    registerToolsIpc((name, fn) => void ctx.ipc(name, (payload) => (fn as (...args: unknown[]) => unknown)(...(Array.isArray(payload) ? payload : []))), host);
    app.taskServer(() => host.workspaceOptions());
    app.toolsInfo(() => host.info());
    // Only for a harness that declares them: with neither, a task starts and moves as without tools.
    const declared = harness as { actions?: Record<string, ActionLike> };
    if (hasPre(declared)) app.prepareTask((info) => host.prepare(info) as ReturnType<Parameters<typeof app.prepareTask>[0]>);
    if (hasExpects(declared)) app.phaseEnded((info) => host.phaseEnded(info));
    ctx.provide(toolsService(host));
    ctx.on.dispose?.(() => {
      host.stop();
      sandbox.release();
    });
    // Not awaited: a mod's main has five seconds, and the start reads, writes and opens a window. That window comes
    // after the app's own, never as its first. A call that needs the tools sooner starts them itself.
    void code
      .windowOpen()
      .then(() => host.start())
      .catch((err: unknown) => log("Could not start the tools", err));
  },
});
