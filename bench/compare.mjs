import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { comparisonCases, libraryVersions, makeComparison } from "./compare-workloads.mjs";

const runFile = promisify(execFile);
const scriptPath = fileURLToPath(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const { values } = parseArgs({
  options: {
    smoke: { type: "boolean", default: false },
    output: { type: "string" },
    child: { type: "string" },
  },
});
const options = values.smoke
  ? { sizes: [100], warmups: 1, rounds: 3, repetitions: 1 }
  : { sizes: [100, 10000], warmups: 4, rounds: 7, repetitions: 2 };

function statistics(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  const standardDeviation = Math.sqrt(samples.reduce((sum, value) =>
    sum + (value - mean) ** 2, 0) / samples.length);
  return { median, min: sorted[0], max: sorted.at(-1), standardDeviation };
}

function measure(experiment) {
  const { run, expected, counts, trace } = makeComparison(experiment);
  const callbackTraceSha256 = createHash("sha256").update(trace.join("\n")).digest("hex");
  const units = values.smoke ? 2 : experiment.rows === 100 ? 100 : 5;
  const retained = new Array(units);
  const batch = () => {
    for (let index = 0; index < units; index++) {
      retained[index] = run();
    }
  };
  for (let round = 0; round < options.warmups; round++) {
    batch();
    retained.fill(undefined);
  }
  const timeUs = [];
  const retainedHeapBytes = [];
  for (let round = 0; round < options.rounds; round++) {
    global.gc();
    const start = performance.now();
    batch();
    timeUs.push((performance.now() - start) * 1000 / units);
    assert.deepEqual(retained.at(-1), expected);
    retained.fill(undefined);
  }
  for (let round = 0; round < options.rounds; round++) {
    global.gc();
    const before = process.memoryUsage().heapUsed;
    batch();
    global.gc();
    retainedHeapBytes.push((process.memoryUsage().heapUsed - before) / units);
    assert.deepEqual(retained.at(-1), expected);
    retained.fill(undefined);
  }
  return {
    ...experiment, units, validated: true, resultCount: expected.length,
    callbackCounts: counts, callbackTraceSha256,
    callbackTracePrefix: trace.slice(0, 12),
    timeUs, timeStats: statistics(timeUs),
    retainedHeapBytes, retainedHeapStats: statistics(retainedHeapBytes),
  };
}

function git(...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

async function fileHash(path) {
  return createHash("sha256").update(await readFile(new URL(path, import.meta.url))).digest("hex");
}

async function main() {
  assert.equal(typeof global.gc, "function", "Run with --expose-gc");
  const cases = comparisonCases(options.sizes);
  if (values.child !== undefined) {
    const index = Number(values.child);
    assert.ok(Number.isInteger(index) && index >= 0 && index < cases.length, "Invalid child case");
    process.stdout.write(`${JSON.stringify(measure(cases[index]))}\n`);
    return;
  }
  const results = [];
  const indices = cases.map((_, index) => index);
  const start = performance.now();
  // Reverse the entire case order on the second independent pass.
  for (let pass = 0; pass < options.repetitions; pass++) {
    const order = pass === 0 ? indices : [...indices].reverse();
    for (const [position, index] of order.entries()) {
      const { stdout } = await runFile(process.execPath, [
        "--expose-gc", scriptPath, ...(values.smoke ? ["--smoke"] : []),
        "--child", String(index),
      ], { timeout: 60000, maxBuffer: 1024 * 1024 });
      results.push({ pass: pass + 1, position, ...JSON.parse(stdout) });
    }
    process.stderr.write(`Pass ${pass + 1}/${options.repetitions}: ${order.length} cases validated\n`);
  }
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const remeda = JSON.parse(await readFile(new URL("../node_modules/remeda/package.json", import.meta.url), "utf8"));
  const report = {
    schemaVersion: 1,
    measuredAt: new Date().toISOString(),
    runtime: { node: process.version, v8: process.versions.v8, packageManager: pkg.packageManager,
      queryable: pkg.version, remeda: remeda.version, ...libraryVersions },
    machine: { platform: os.platform(), release: os.release(), arch: os.arch(),
      cpu: os.cpus()[0].model, logicalCpus: os.cpus().length, memoryBytes: os.totalmem() },
    git: { sha: git("rev-parse", "HEAD"), runtimeSourceDirty: git("status", "--porcelain", "--", "src"),
      benchmarkSha256: await fileHash("./compare.mjs"),
      workloadsSha256: await fileHash("./compare-workloads.mjs"),
      distEntrySha256: await fileHash("../dist/index.js"), lockfileSha256: await fileHash("../pnpm-lock.yaml") },
    options, elapsedMs: performance.now() - start,
    methodology: {
      command: `pnpm build && node --expose-gc bench/compare.mjs${values.smoke ? " --smoke" : ""}`,
      timing: "microseconds per query; fresh sequential child per case; warmup and explicit GC outside timing; retained outputs",
      memory: "separate post-GC heapUsed difference in bytes per query while outputs remain reachable; not allocation, peak memory or RSS",
      boundary: "prepared excludes record normalization/query construction; end-to-end includes it, both exclude deterministic raw input generation",
      semantics: "compare exact output independently; callback trace hash distinguishes eager stage-wise and fused per-entry ordering; values-only callbacks deliberately do not use keys",
    },
    results,
  };
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (values.output) {
    await writeFile(values.output, json);
  } else {
    process.stdout.write(json);
  }
}

await main();
