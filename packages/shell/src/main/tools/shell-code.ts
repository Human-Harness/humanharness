// Gives the tools mod's sandbox the core's own code, for the core's call sites and the CLI, which reach it through the
// re-exports beside this file. Imported first by each of them.
import { bindShellCode } from "../../../../mods/tools/src/shell-code";
import { Broker } from "../broker/broker";
import * as brokerChecks from "../broker/broker-checks";
import { readFixtureFiles } from "../plugin-fixture-files";
import * as pluginProtocol from "../plugin-protocol";
import { plainLine } from "../jobs/one-line";
import { expectsMissRecord, preRecord } from "../usage-log";

bindShellCode({ Broker, brokerChecks, pluginProtocol, readFixtureFiles, plainLine, preRecord, expectsMissRecord });
