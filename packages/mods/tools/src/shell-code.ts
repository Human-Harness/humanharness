/**
 * The core's code the tools run on and that stays the core's: the one-line rule and the tools' usage rows. The mod never
 * imports it (types aside, which the build erases): whoever runs the sandbox binds it first, in the shape of
 * `ctx.app.harnessCode().shell`. For the CLI that is `toolsShellCode` (`@humanharness/shell/tool-code`). The broker and
 * its helpers are the mod's own (broker/, fixture-files.ts, sandbox-protocol.ts).
 */
export interface ShellCode {
  plainLine: typeof import("../../../shell/src/main/jobs/one-line").plainLine;
  preRecord: typeof import("../../../shell/src/main/usage-log").preRecord;
  expectsMissRecord: typeof import("../../../shell/src/main/usage-log").expectsMissRecord;
}

let bound: ShellCode | null = null;

export function bindShellCode(code: ShellCode): void {
  bound = code;
}

/** The bound code; a use before it is bound is a wiring mistake. */
export function shellCode(): ShellCode {
  if (!bound) throw new Error("The tools sandbox has no shell code bound");
  return bound;
}
