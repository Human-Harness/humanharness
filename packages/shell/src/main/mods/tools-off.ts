// What the core answers for the harness's tools. They are a mod's: the core only refuses what needs them while no mod
// runs them (switched off, failed, or the mods restarting), and its job runner reaches them through the mod's service.
import { type LoadedHarness, hasPre } from "@humanharness/harness-sdk";
import type { RecipeToolsHost, RecipeToolsService } from "../jobs/recipe-tools";
import type { TaskDeps } from "../task-manager";

export const TOOLS_OFF = "Tools are off";

const off = async () => ({ ok: false as const, error: TOOLS_OFF });

/** TaskDeps.prepare with no mod's own: an action with pre-steps (optional ones too) refuses to start. */
export function toolsOffPrepare(harness: LoadedHarness): NonNullable<TaskDeps["prepare"]> | undefined {
  if (!hasPre(harness)) return undefined;
  return async ({ action }) => ({
    text: "",
    items: [],
    views: [],
    ...(Object.hasOwn(harness.actions, action) && harness.actions[action].pre?.length ? { failed: TOOLS_OFF } : {}),
  });
}

/** What the job runner takes of the service the tools mod provides, by shape. Temporary (step 9). */
export interface ProvidedTools extends RecipeToolsService, Pick<RecipeToolsHost, "registry" | "withRunTrailer" | "trace"> {}

/** In the service's place: nothing runs, and a job reaches neither the web nor commands. */
const offService: RecipeToolsService = {
  runToolStep: off,
  jobLimits: (_harness, job) => ({ job: job ?? "(unknown)", web: false, exec: false }),
  lastCallOf: () => null,
};

/** The tools as the jobs' wiring takes them: `provided` is looked up at each use, since the mods start later and may restart. */
export function modRecipeTools(provided: () => ProvidedTools | undefined): RecipeToolsHost {
  return {
    registry: {
      call: async (call) => provided()?.registry.call(call) ?? off(),
      meta: async (id) => provided()?.registry.meta(id) ?? null,
      note: async (note) => provided()?.registry.note(note),
    },
    withRunTrailer: (trailer, fn) => {
      const tools = provided();
      return tools ? tools.withRunTrailer(trailer, fn) : fn();
    },
    trace: async (id) => (await provided()?.trace(id)) ?? [],
    service: () => provided() ?? offService,
  };
}
