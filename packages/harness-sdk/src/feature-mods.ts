import { z } from "zod";
import { backendSchema } from "./hatches";
import { type HarnessSecret, secretsSchema } from "./secrets";
import { toolsSchema } from "./tools";

/**
 * The three features that are core mods (`tools`, `secrets`, `backend`): each one's config is its key under `mods`, and
 * the parsed manifest carries it back as `tools`, `secrets` and `backend`, which is what the core reads.
 */
export interface FeatureFields {
  /** Typed code the AI, the UI and the runner call (tools spec §3), from `mods.tools`. Absent: none (D0). */
  tools?: Record<string, string>;
  /** Keys the person pastes for the harness's tools (tools spec §9), from `mods.secrets.keys`. Absent: none (D0). */
  secrets?: HarnessSecret[];
  /** The harness's own process for its UI (hatches spec §4), from `mods.backend.entry`. Absent: none (D0). */
  backend?: string;
}

const CONFIGS = {
  tools: toolsSchema,
  secrets: z.strictObject({ keys: secretsSchema }),
  backend: z.strictObject({ entry: backendSchema }),
};

/** The three fields, read from `mods`; each problem of a mod's config goes to `issue`, under `mods.<id>`. */
export function featureFields(mods: Record<string, unknown> | undefined, issue: (i: z.core.$ZodSuperRefineIssue) => void = () => {}): FeatureFields {
  const read = <S extends z.ZodType>(id: string, schema: S): z.output<S> | undefined => {
    if (!mods || !Object.hasOwn(mods, id)) return undefined;
    const config = schema.safeParse(mods[id]);
    if (config.success) return config.data;
    // The whole issue: a bad tool id's message is nested inside zod's `invalid_key` one.
    for (const i of config.error.issues) issue({ ...i, path: ["mods", id, ...i.path] } as z.core.$ZodSuperRefineIssue);
    return undefined;
  };
  const tools = read("tools", CONFIGS.tools);
  const secrets = read("secrets", CONFIGS.secrets);
  const backend = read("backend", CONFIGS.backend);
  return { ...(tools ? { tools } : {}), ...(secrets ? { secrets: secrets.keys } : {}), ...(backend ? { backend: backend.entry } : {}) };
}

const OLD_KEYS = {
  tools: "Tools are a mod's: move the top-level `tools` key to `mods.tools`",
  secrets: "Secrets are a mod's: move the top-level `secrets` key to `mods.secrets.keys`",
  backend: "The backend is a mod's: move the top-level `backend` key to `mods.backend.entry`",
};

/**
 * Marks a parsed manifest, whose three fields the parse filled itself: `loadHarness` parses `defineHarness`'s result
 * again. `Symbol.for`, since a built harness may carry its own copy of this package; not enumerable, so a copy that adds
 * a key by hand loses the mark and is refused.
 */
const PARSED = Symbol.for("humanharness.manifest.parsed");
export const markParsed = <T extends object>(manifest: T): T => Object.defineProperty(manifest, PARSED, { value: true });

/** The old top-level keys a manifest still has, each with where it moved. */
export function oldKeyProblems(value: object): { key: string; message: string }[] {
  if ((value as { [PARSED]?: unknown })[PARSED] === true) return [];
  return Object.entries(OLD_KEYS).flatMap(([key, message]) => ((value as Record<string, unknown>)[key] !== undefined ? [{ key, message }] : []));
}

/** What a manifest asks of the tools mod without declaring it: pre-steps, expects and recipe steps run tools. */
export function undeclaredToolsProblems(h: {
  actions: Record<string, { pre?: unknown; preTokens?: unknown; phases?: { expects?: unknown }[] }>;
  jobs?: Record<string, { steps?: unknown }>;
}): { path: (string | number)[]; message: string }[] {
  const out: { path: (string | number)[]; message: string }[] = [];
  for (const [id, a] of Object.entries(h.actions)) {
    if (a.pre !== undefined) out.push({ path: ["actions", id, "pre"], message: "pre runs the harness's tools: declare them in mods.tools" });
    if (a.preTokens !== undefined) out.push({ path: ["actions", id, "preTokens"], message: "preTokens caps the data pre prepares: declare the tools in mods.tools" });
    (a.phases ?? []).forEach((p, i) => {
      if (p.expects !== undefined) out.push({ path: ["actions", id, "phases", i, "expects"], message: "expects names the harness's tools: declare them in mods.tools" });
    });
  }
  for (const [id, j] of Object.entries(h.jobs ?? {})) {
    if (j.steps !== undefined) out.push({ path: ["jobs", id, "steps"], message: "a recipe's steps run the harness's tools: declare them in mods.tools" });
  }
  return out;
}
