import path from "node:path";
import { buildHarnessMods, modBuildMessage } from "@humanharness/mod-sdk/bundle";
import { CORE_MOD_SWITCHES } from "@humanharness/shell/tasks";
import { CliError } from "./cli";

/**
 * The harness's mods with TypeScript or JSX entries into `<harness>/dist/mods/` (minimal-core spec §8), where the app
 * loads them; how many it built. Nothing is written without one. Throws a `CliError` naming each mod that fails.
 */
export async function buildMods(root: string): Promise<number> {
  const r = await buildHarnessMods({ modsDir: path.join(root, "mods"), outDir: path.join(root, "dist", "mods"), skip: Object.keys(CORE_MOD_SWITCHES) });
  if (r.problems.length > 0) throw new CliError(modBuildMessage(r.problems));
  return r.built.length;
}
