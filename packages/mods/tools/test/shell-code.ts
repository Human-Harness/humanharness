// Binds the shell's code the tools run on, as the app and the CLI do before they run a sandbox.
import { toolsShellCode } from "../../../shell/src/main/plugin-cli";
import { bindShellCode } from "../src/shell-code";

bindShellCode(toolsShellCode);
