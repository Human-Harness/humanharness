import type { LoadedHarness, ToolMeta, ToolStep } from "@humanharness/harness-sdk";
import type { JobLimits, StepValues } from "@humanharness/mod-sdk/core";
import type { ToolCallView } from "@humanharness/protocol";
import type { HistoryTrailer } from "@humanharness/workspace";

/**
 * What the core's job runner needs of the tools for a recipe's tool steps (tools spec §7), by shape: the tools are a
 * mod's, and the core takes no type or code from it. Temporary: until the job runner leaves the core (step 9), it
 * reaches them through the service the mod provides.
 */

/** One call as a job makes it (caller "job"). */
export interface RecipeToolCall {
  tool: string;
  args: unknown;
  caller: "ui" | "agent" | "pre" | "job";
  scope: string | null;
  task?: string;
  job?: string;
  run?: string;
  phase?: string;
  limits?: JobLimits;
  inputs?: Record<string, unknown>;
  post?: boolean;
}

export type RecipeToolAnswer = { ok: true; result: unknown; summary?: string; requestAi?: { input: unknown } } | { ok: false; error: string; summary?: string };

export interface StepRegistry {
  call(c: RecipeToolCall): Promise<RecipeToolAnswer>;
  meta(id: string): Promise<ToolMeta | null>;
}

/** The call fields every call of a recipe's steps shares. */
export type StepCallBase = Omit<RecipeToolCall, "tool" | "args" | "inputs">;

export type StepOutcome = { ok: true; value: unknown; summary?: string; requestAi?: { input: unknown } } | { ok: false; error: string; summary?: string };

/** One tool step, once or once per `forEach` item; a failed call is an outcome, not a throw. */
export type RunToolStep = (r: StepRegistry, step: ToolStep, values: StepValues, base: StepCallBase) => Promise<StepOutcome>;

/** The helpers of the service the tools mod provides. */
export interface RecipeToolsService {
  runToolStep: RunToolStep;
  jobLimits(h: Pick<LoadedHarness, "permissions" | "jobs">, job: string | undefined): JobLimits;
  lastCallOf(trace: readonly ToolCallView[]): { tool: string; resultSummary: string } | null;
}

/** The tools as the jobs' wiring takes them. */
export interface RecipeToolsHost {
  registry: StepRegistry & {
    note(n: { tool: string; caller: RecipeToolCall["caller"]; task?: string; run?: string; phase?: string; text: string }): Promise<void>;
  };
  withRunTrailer<T>(trailer: HistoryTrailer, fn: () => Promise<T>): Promise<T>;
  trace(id: string): Promise<ToolCallView[]>;
  /** Looked up at each use: the mod may be switched off or restarted while the app runs. */
  service(): RecipeToolsService;
}
