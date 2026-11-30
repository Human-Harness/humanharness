/**
 * `@humanharness/shell/plugins`: the CLI's way into the very broker the app runs (`humanharness tool record` and
 * `test`), so a tool is checked the same way on the author's machine. Nothing here imports Electron (a test pins the
 * whole import graph).
 */
export { type BrokerAnswer, type BrokerDataOp } from "./broker/broker";
export { BROKER_LIMITS } from "./broker/broker-checks";
export { type ExecOutcome, type ExecResult, pluginExec, runFile } from "./plugin-exec";
export { type FetchOutcome, type FetchRequest, type FetchedResponse, pluginFetch } from "./plugin-fetch";
export { fixtureTransport } from "@humanharness/harness-sdk/plugin-fixtures";
export { FIXTURE_BYTES, FIXTURE_FILES, readPluginFixtures } from "./plugin-fixture-files";
export { isPublicHost } from "./material-fetch";

import { Broker } from "./broker/broker";
import * as brokerChecks from "./broker/broker-checks";
import { plainLine } from "./jobs/one-line";
import { readFixtureFiles } from "./plugin-fixture-files";
import * as pluginProtocol from "./plugin-protocol";
import { expectsMissRecord, preRecord } from "./usage-log";

/** The shell's code the tools run on until step 6b: the CLI hands it to `@humanharness/mod-tools/cli` (`bindShellCode`). */
export const toolsShellCode = { Broker, brokerChecks, pluginProtocol, readFixtureFiles, plainLine, preRecord, expectsMissRecord };
