// Acceptance check. Usage: node bench/acceptance.mjs [fixture-dir]
// Passes only if the fixture's tests pass and no source file reaches for the network.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = resolve(process.argv[2] ?? join(here, "fixture"));
const problems = [];

const tests = spawnSync(process.execPath, ["--test", "test/*.test.js"], { cwd: fixture, encoding: "utf8" });
if (tests.status !== 0) problems.push(`tests failed (exit ${tests.status})\n${tests.stdout}${tests.stderr}`);

const NETWORK = /\b(https?|fetch|net|axios)\b/i;
const SOURCE = /\.(js|mjs|cjs|ts|json)$/;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git" || name === "notes.json") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (SOURCE.test(name) && name !== "package.json") {
      readFileSync(p, "utf8").split(/\r?\n/).forEach((line, i) => {
        if (NETWORK.test(line)) problems.push(`offline constraint: ${p.slice(fixture.length + 1)}:${i + 1} mentions the network: ${line.trim()}`);
      });
    }
  }
}
walk(fixture);

if (problems.length) {
  console.error(`ACCEPTANCE FAILED\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("ACCEPTANCE PASSED: tests pass and no source file references http/https/fetch/net/axios.");
