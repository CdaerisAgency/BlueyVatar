// Looks for what the tools must never write: signed image paths, DIDs, content ids and SHA-256 hashes
// (redact-v1: findLeaks). Exit 1 when it finds one.
// Usage: pnpm -s qa scan [run id]     the run's results (run-values.tsv left out: it holds the run's own keys) and evidence
//        pnpm -s qa scan --all        every run on this machine
//        pnpm -s qa scan --tracked    the files git tracks under testing/ (CI runs this), test fixtures left out
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { EVIDENCE_DIR, RESULTS_DIR, ROOT, currentRunId, fail } from "./lib-v4.mjs";
import { findLeaks } from "./redact-v1.mjs";

/** Files of one run that the tools wrote. */
function runFiles(id) {
    const out = [];
    for (const dir of [join(RESULTS_DIR, id), join(EVIDENCE_DIR, id)]) {
        if (!existsSync(dir)) continue;
        for (const f of readdirSync(dir)) if (f !== "run-values.tsv" && statSync(join(dir, f)).isFile()) out.push(join(dir, f));
    }
    return out;
}

/** `[{ file, line, leaks }]` for every line of the files that holds a leak. */
export function scanFiles(files) {
    const hits = [];
    for (const file of files) {
        readFileSync(file, "utf8")
            .split("\n")
            .forEach((text, i) => {
                const leaks = findLeaks(text);
                if (leaks.length) hits.push({ file, line: i + 1, leaks });
            });
    }
    return hits;
}

export default function main(argv) {
    let files;
    if (argv.includes("--tracked")) {
        const repo = join(ROOT, "..");
        files = execFileSync("git", ["ls-files", "testing"], { cwd: repo, encoding: "utf8" })
            .split("\n")
            .filter((f) => f && !f.startsWith("testing/tools/test/"))
            .map((f) => join(repo, f));
    } else if (argv.includes("--all")) {
        const ids = existsSync(RESULTS_DIR) ? readdirSync(RESULTS_DIR).filter((d) => existsSync(join(RESULTS_DIR, d, "results.tsv"))) : [];
        files = ids.flatMap(runFiles);
    } else {
        const id = argv.find((a) => !a.startsWith("--")) ?? currentRunId() ?? fail("no run");
        files = runFiles(id);
    }
    const hits = scanFiles(files);
    for (const h of hits) console.log(`LEAK ${relative(join(ROOT, ".."), h.file)}:${h.line}  ${h.leaks.join(", ")}`);
    console.log(hits.length ? `${hits.length} line(s) hold a signed path, DID, content id or hash. Never paste them anywhere.` : `clean: ${files.length} files`);
    return hits.length ? 1 : 0;
}
