// `@humanharness/shell/tools`: the tools mod's Electron-free entry with the shell's code already bound. The CLI takes
// `@humanharness/mod-tools/cli` and binds the code itself.
import "./shell-code";
export * from "../../../../mods/tools/src/tool-cli";
