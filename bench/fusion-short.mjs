import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { Session } from "node:inspector";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";

const { values: args } = parseArgs({
  options: {
    baseline: { type: "string" },
    candidate: { type: "string" },
    output: { type: "string" },
    smoke: { type: "boolean", default: false },
    child: { type: "string" },
    module: { type: "string" },
    profile: { type: "boolean", default: false },
  },
});
const runFile = promisify(execFile);
const script = fileURLToPath(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const options = args.smoke ? { warmups: 1, rounds: 3, passes: 1 }
  : { warmups: 4, rounds: 7, passes: 2 };
const depths = [0, 1, 2, 16];
const specs = [];
for (const depth of depths) {
  for (const source of ["record", "sequence"]) {
    for (const prefix of [false, true]) {
      specs.push({ depth, source, prefix, rows: 1, phase: "construct", units: 5000 });
      for (const rows of [1, 10000]) {
        const units = rows === 1 ? 1000 : prefix && source === "sequence" ? 500 : 10;
        for (const phase of ["consume", "end-to-end"]) {
          specs.push({ depth, source, prefix, rows, phase, units });
        }
      }
    }
  }
  specs.push({ depth, source: "sequence", prefix: false, rows: 0, phase: "startup", units: 2000 });
}
const cases = args.smoke ? specs.filter(s => s.depth === 2 && s.source === "sequence") : specs;
const caseId = spec => `${spec.source}/${spec.rows}/${spec.depth}/${spec.prefix ? "prefix" : "full"}/${spec.phase}`;

async function workload(modulePath, spec) {
  const { createQueryable, LAZY, MAP, WHERE, LIMIT, SORT, ENTRIES } =
    await import(pathToFileURL(modulePath).href);
  const entries = Array.from({ length: spec.rows }, (_, i) => [`row${i}`, i]);
  const record = createQueryable(Object.fromEntries(entries));
  const source = spec.source === "record" ? record : record[SORT]((a, b) => a - b);
  const project = value => value + 1;
  const keep = (_value, key) => key.charCodeAt(key.length - 1) % 2 === 0;
  const build = (mapper = project, predicate = keep) => {
    let query = source[LAZY]();
    for (let stage = 0; stage < spec.depth; stage++) {
      query = stage % 2 === 0 ? query[WHERE](predicate) : query[MAP](mapper);
    }
    return spec.prefix ? query[LIMIT](5) : query;
  };

  const expected = [];
  const trace = [];
  for (const [key, original] of entries) {
    let value = original;
    let accepted = true;
    for (let stage = 0; stage < spec.depth; stage++) {
      if (stage % 2 === 0) {
        trace.push(["where", key, value]);
        if (!keep(value, key)) {
          accepted = false;
          break;
        }
      } else {
        trace.push(["map", key, value]);
        value = project(value);
      }
    }
    if (accepted) {
      expected.push([key, value]);
    }
    if (spec.prefix && expected.length === 5) {
      break;
    }
  }
  const observed = [];
  const instrumented = build(
    (value, key) => { observed.push(["map", key, value]); return project(value); },
    (value, key) => { observed.push(["where", key, value]); return keep(value, key); },
  );
  assert.deepEqual(observed, [], "construction must not execute callbacks");
  assert.deepEqual(instrumented[ENTRIES](), expected);
  assert.deepEqual(observed, trace);
  observed.length = 0;
  assert.deepEqual(instrumented[ENTRIES](), expected);
  assert.deepEqual(observed, trace, "a repeated consumption must execute callbacks afresh");
  const prepared = build();
  const execute = spec.phase === "construct" ? () => build()
    : spec.phase === "end-to-end" ? () => build()[ENTRIES]()
      : () => prepared[ENTRIES]();
  const check = result => assert.deepEqual(spec.phase === "construct" ? result[ENTRIES]() : result, expected);
  check(execute());
  return { execute, check, resultCount: expected.length, callbackCount: trace.length };
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((sum, sample) => sum + sample, 0) / samples.length;
  return { median: sorted[Math.floor(sorted.length / 2)], min: sorted[0], max: sorted.at(-1),
    standardDeviation: Math.sqrt(samples.reduce((sum, sample) => sum + (sample - mean) ** 2, 0) / samples.length) };
}

async function measure(modulePath, spec) {
  const { execute, check, resultCount, callbackCount } = await workload(modulePath, spec);
  const units = args.smoke ? 10 : spec.units;
  const retained = new Array(units);
  const batch = () => {
    for (let index = 0; index < units; index++) {
      retained[index] = execute();
    }
  };
  for (let round = 0; round < options.warmups; round++) {
    batch();
    retained.fill(undefined);
  }
  const samplesUs = [];
  for (let round = 0; round < options.rounds; round++) {
    global.gc();
    const start = performance.now();
    batch();
    samplesUs.push((performance.now() - start) * 1000 / units);
    check(retained.at(-1));
    retained.fill(undefined);
  }
  return { case: caseId(spec), ...spec, units, validated: true, resultCount, callbackCount,
    samplesUs, stats: summarize(samplesUs) };
}

async function profile(modulePath, spec) {
  const { execute, check } = await workload(modulePath, spec);
  const session = new Session();
  session.connect();
  const post = promisify(session.post).bind(session);
  let last;
  for (let i = 0; i < 1000; i++) {
    last = execute();
  }
  await post("Profiler.enable");
  await post("Profiler.setSamplingInterval", { interval: 100 });
  await post("Profiler.start");
  const start = performance.now();
  let iterations = 0;
  while (performance.now() - start < 500) {
    for (let i = 0; i < 100; i++) {
      last = execute();
    }
    iterations += 100;
  }
  const { profile: cpu } = await post("Profiler.stop");
  session.disconnect();
  check(last);
  const nodes = new Map(cpu.nodes.map(node => [node.id, node.callFrame]));
  const counts = new Map();
  for (const id of cpu.samples ?? []) {
    const frame = nodes.get(id);
    const label = `${frame.functionName || "(anonymous)"} @ ${frame.url.split("/").at(-1) || "(VM)"}:${frame.lineNumber + 1}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return { case: caseId(spec), iterations, totalSamples: cpu.samples?.length ?? 0,
    selfSamples: [...counts].sort((a, b) => b[1] - a[1]).map(([frame, samples]) => ({ frame, samples })) };
}

async function makeControl(baseline, folder) {
  // The comparison uses the exact baseline build and substitutes only the two
  // fusion entry points; direct WHERE/MAP generators and all other code are unchanged.
  const destination = join(folder, "direct");
  await cp(dirname(baseline), destination, { recursive: true });
  await rename(join(destination, "fusion.js"), join(destination, "fusion-baseline.js"));
  await writeFile(join(destination, "fusion.js"), [
    'export { defer, filterEntries, mapEntries } from "./fusion-baseline.js";',
    'import { defer, filterEntries, mapEntries } from "./fusion-baseline.js";',
    'export function fuseWhere(source, predicate) { return defer(filterEntries, source, predicate); }',
    'export function fuseMap(source, fn) { return defer(mapEntries, source, fn); }',
    "",
  ].join("\n"));
  return join(destination, "index.js");
}

async function sha(path) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

async function main() {
  assert.equal(typeof global.gc, "function", "Run with --expose-gc");
  if (args.child !== undefined) {
    assert.ok(args.module);
    const spec = cases.find(item => caseId(item) === args.child);
    assert.ok(spec, `Unknown case ${args.child}`);
    process.stdout.write(`${JSON.stringify(await (args.profile ? profile : measure)(args.module, spec))}\n`);
    return;
  }
  assert.ok(args.baseline, "--baseline must name a compiled baseline index.js");
  const baseline = resolve(args.baseline);
  const scratch = await mkdtemp(join(os.tmpdir(), "queryable-direct-fusion-"));
  try {
    const modules = { baseline, direct: await makeControl(baseline, scratch),
      ...(args.candidate ? { candidate: resolve(args.candidate) } : {}) };
    const results = [];
    const profiles = [];
    const variants = Object.keys(modules);
    const child = async (name, spec, profiling = false) => {
      const { stdout } = await runFile(process.execPath, [
        "--expose-gc", script, ...(args.smoke ? ["--smoke"] : []),
        "--module", modules[name], "--child", caseId(spec), ...(profiling ? ["--profile"] : []),
      ], { timeout: 60000, maxBuffer: 1024 * 1024 });
      return JSON.parse(stdout);
    };
    for (let pass = 0; pass < options.passes; pass++) {
      const order = pass === 0 ? variants : [...variants].reverse();
      const caseOrder = pass === 0 ? cases : [...cases].reverse();
      for (const spec of caseOrder) {
        for (const variant of order) {
          results.push({ pass: pass + 1, variant, ...await child(variant, spec) });
        }
      }
      process.stderr.write(`Pass ${pass + 1}/${options.passes}: ${caseOrder.length * variants.length} cases validated\n`);
    }
    const profileCases = cases.filter(s => s.source === "sequence" && (
      s.depth === 2 && ((s.phase === "construct" && !s.prefix) || s.phase === "startup" ||
        (s.rows === 10000 && s.prefix && s.phase === "consume")) ||
      s.depth === 16 && s.rows === 10000 && !s.prefix && s.phase === "consume"));
    for (const spec of profileCases) {
      for (const variant of variants) {
        profiles.push({ variant, ...await child(variant, spec, true) });
      }
    }
    const moduleHashes = Object.fromEntries(await Promise.all(variants.map(async name => [
      name, { index: await sha(modules[name]), fusion: await sha(join(dirname(modules[name]), "fusion.js")) },
    ])));
    const report = {
      measuredAt: new Date().toISOString(), runtime: { node: process.version, v8: process.versions.v8 },
      machine: { platform: os.platform(), arch: os.arch(), release: os.release(), cpu: os.cpus()[0].model,
        logicalCpus: os.cpus().length, memoryBytes: os.totalmem() },
      baseCheckout: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
      benchmarkSha256: await sha(script), moduleHashes, options,
      methodology: "Separate chain construction, prepared-chain consumption (including iterator preparation), empty prepared-chain startup, and end-to-end chain+consumption. Fresh sequential children and reversed case/variant order. Separate 100us-interval CPU sampler; self sample counts only, not timing or allocation measurements.",
      results, profiles,
    };
    const json = `${JSON.stringify(report, null, 2)}\n`;
    if (args.output) {
      await writeFile(args.output, json);
    } else {
      process.stdout.write(json);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

await main();
