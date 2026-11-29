/**
 * The shell's code the sandbox runs on until step 6b: the core broker and its argument rules, the plugin protocol's
 * checks, the fixture file reader and the one-line rule. The mod never imports it (types aside, which the build
 * erases): whoever runs the sandbox binds it first, in the shape of `ctx.app.harnessCode().shell`. For the core's own
 * call sites and the CLI that is the shell (shell/src/main/tools/shell-code.ts).
 */
export interface ShellCode {
  Broker: typeof import("../../../shell/src/main/broker/broker").Broker;
  brokerChecks: Pick<typeof import("../../../shell/src/main/broker/broker-checks"), "BROKER_LIMITS" | "CONTROLS" | "oneLine" | "str">;
  pluginProtocol: Pick<typeof import("../../../shell/src/main/plugin-protocol"), "PLUGIN_CSP" | "inside" | "only" | "plain" | "text" | "tooDeep">;
  readFixtureFiles: typeof import("../../../shell/src/main/plugin-fixture-files").readFixtureFiles;
  plainLine: typeof import("../../../shell/src/main/tools/one-line").plainLine;
}

let bound: ShellCode | null = null;
const waiting: ((code: ShellCode) => void)[] = [];

export function bindShellCode(code: ShellCode): void {
  bound = code;
  for (const use of waiting.splice(0)) use(code);
}

/** The bound code; a use before it is bound is a wiring mistake. */
export function shellCode(): ShellCode {
  if (!bound) throw new Error("The tools sandbox has no shell code bound");
  return bound;
}

/** Runs `use` once the code is bound (at once when it already is): for a value a module exports. */
export function whenShellCode(use: (code: ShellCode) => void): void {
  if (bound) use(bound);
  else waiting.push(use);
}
