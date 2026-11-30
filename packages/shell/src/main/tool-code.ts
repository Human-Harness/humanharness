/**
 * `@humanharness/shell/tool-code`: the core's own pieces the tools run on, for the CLI, so a tool is checked the same
 * way on the author's machine. The broker and its helpers are the tools mod's (`@humanharness/mod-tools/cli`). Nothing
 * here imports Electron (a test pins the whole import graph).
 */
export { isPublicHost } from "./material-fetch";

import { plainLine } from "./jobs/one-line";
import { expectsMissRecord, preRecord } from "./usage-log";

/** The core's code the tools run on: the CLI hands it to `@humanharness/mod-tools/cli` (`bindShellCode`). */
export const toolsShellCode = { plainLine, preRecord, expectsMissRecord };
