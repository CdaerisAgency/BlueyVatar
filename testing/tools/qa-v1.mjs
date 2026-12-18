#!/usr/bin/env node
// The one entry point of the staging QA tools: `pnpm -s qa <command>` from the repository root. The command names
// stay the same when a tool file gets a new version, so docs and agents never name a tool file.
import { QaError } from "./lib-v4.mjs";

const COMMANDS = {
    preflight: ["preflight-v1.mjs", "check that a run can start"],
    "new-run": ["new-run-v4.mjs", "start a run: --tier smoke|core|full [--handle <handle>]"],
    "run-out": ["run-out-v1.mjs", "run every signed-out row (no browser)"],
    next: ["show-row-v4.mjs", "record rows that cannot run and print the next signed-in row"],
    show: ["show-row-v4.mjs", "print one row: <row id> [--full]"],
    list: ["show-row-v4.mjs", "list rows and results: [suite]"],
    judge: ["record-v4.mjs", "judge and record a signed-in row: <row id> --json-file <path|->"],
    result: ["record-v4.mjs", "record a result the judge cannot give: <row id> --result '<value>' --note '<why>'"],
    "finding-update": ["record-v4.mjs", "manager: <finding id> --status <status> --note '<why>' [--issue N]"],
    key: ["record-v4.mjs", "record a run key: '<key>' '<value>' --id <row id>"],
    get: ["record-v4.mjs", "print a run key: '<key>'"],
    save: ["record-v4.mjs", "save stdin as evidence: '<file name>'"],
    "clear-stop": ["record-v4.mjs", "user: lift a stop: --reason '<why>'"],
    summary: ["summary-v4.mjs", "print a run: [run id]"],
    validate: ["validate-plan-v4.mjs", "check the plan and the docs"],
    scan: ["scan-v1.mjs", "look for signed paths, DIDs and hashes the tools must not write: [run id] | --all | --tracked"],
    fetch: ["fetch-v4.mjs", "one signed-out request: <url> [--follow]"],
    "page-script": ["browser-v1.mjs", "print a page script for the Claude pane: read|viewer|hosts|header"],
};
// These tools take their arguments without the command word; the others dispatch on it.
const BARE = ["preflight", "new-run", "run-out", "summary", "validate", "fetch", "page-script", "scan"];

// Git Bash on Windows rewrites an argument that starts with "/" into "C:/Program Files/Git/...". Undo it.
const [cmd, ...rest] = process.argv.slice(2).map((a) => a.replace(/^[A-Za-z]:\/Program Files\/Git(?=\/)/, ""));
if (!COMMANDS[cmd]) {
    console.error("usage: pnpm -s qa <command>\n" + Object.entries(COMMANDS).map(([k, [, help]]) => `  ${k.padEnd(15)} ${help}`).join("\n"));
    process.exit(2);
}
try {
    const { default: main } = await import(`./${COMMANDS[cmd][0]}`);
    process.exitCode = (await main(BARE.includes(cmd) ? rest : [cmd, ...rest])) ?? 0;
} catch (e) {
    if (!(e instanceof QaError)) throw e;
    console.error(e.message);
    process.exitCode = e.code;
}
