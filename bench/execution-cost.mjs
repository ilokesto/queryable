import assert from "node:assert/strict";
import { Session } from "node:inspector";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import os from "node:os";

const [dist, output, profileMode] = process.argv.slice(2);
assert.ok(dist && output, "node --expose-gc bench/execution-cost.mjs DIST OUTPUT [profile]");
assert.equal(typeof global.gc, "function");
const q = await import(pathToFileURL(resolve(dist, "index.js")).href);
const {
  createQueryable, createQuerySequence, LAZY, SORT, MAP, WHERE, VALUES, ENTRIES,
  KEYS, REDUCE, STATS, REDUCE_BY, COUNT_BY, TO_SET, TO_OBJECT, FIRST, COUNT,
} = q;

const cheap = n => n + 1;
function expensive(n) {
  let x = n;
  for (let i = 0; i < 24; i++) x = Math.imul(x ^ i, 0x45d9f3b);
  return x >>> 0;
}
const rowData = n => Array.from({ length: n }, (_, i) => [`k${i}`, i]);
function makeCases(size) {
  const rows = rowData(size);
  const record = createQueryable(Object.fromEntries(rows));
  const ordered = record[SORT](() => 0);
  const factory = createQuerySequence(() => rows);
  const sources = [
    ["record", record], ["ordered", ordered], ["lazy-record", record[LAZY]()],
    ["factory", factory],
  ];
  const cases = [];
  for (const [mode, source] of sources) {
    cases.push(
      { name: `${mode}/values`, run: () => source[VALUES](), expected: rows.map(e => e[1]) },
      { name: `${mode}/entries`, run: () => source[ENTRIES](), expected: rows },
      { name: `${mode}/keys`, run: () => source[KEYS](), expected: rows.map(e => e[0]) },
      { name: `${mode}/set`, run: () => source[TO_SET](), expected: new Set(rows.map(e => e[1])) },
      { name: `${mode}/object`, run: () => source[TO_OBJECT](), expected: Object.fromEntries(rows) },
      { name: `${mode}/count`, run: () => source[COUNT](), expected: size },
    );
    for (const [cost, fn] of [["cheap", cheap], ["expensive", expensive]]) {
      const ns = rows.map(e => fn(e[1]));
      const sum = ns.reduce((a, b) => a + b, 0);
      cases.push(
        { name: `${mode}/reduce-${cost}`, run: () => source[REDUCE]((a, v) => a + fn(v), 0), expected: sum },
        { name: `${mode}/stats-${cost}`, run: () => source[STATS](fn), expected: { count: size, sum, average: sum / size, min: Math.min(...ns), max: Math.max(...ns) } },
      );
    }
    cases.push(
      { name: `${mode}/reduce-by`, run: () => source[REDUCE_BY](v => `g${v % 64}`, () => 0, (a, v) => a + v),
        expected: Object.assign(Object.create(null), rows.reduce((a, [, v]) => { const k = `g${v % 64}`; a[k] = (a[k] ?? 0) + v; return a; }, {})) },
      { name: `${mode}/count-by`, run: () => source[COUNT_BY](v => `g${v % 64}`),
        expected: Object.assign(Object.create(null), rows.reduce((a, [, v]) => { const k = `g${v % 64}`; a[k] = (a[k] ?? 0) + 1; return a; }, {})) },
    );
  }
  // Composition and consumption are intentionally separate; no fusion rewrite.
  const prepared = record[LAZY]()[WHERE](v => v % 2 === 0)[MAP](cheap);
  cases.push(
    { name: "lazy-chain/build", run: () => record[LAZY]()[WHERE](v => v % 2 === 0)[MAP](cheap), check: result => assert.equal(result[FIRST](), 1) },
    { name: "lazy-chain/consume", run: () => prepared[VALUES](), expected: rows.map(e => e[1]).filter(v => v % 2 === 0).map(cheap) },
    { name: "eager-chain/construct-and-execute", run: () => record[WHERE](v => v % 2 === 0)[MAP](cheap)[VALUES](), expected: rows.map(e => e[1]).filter(v => v % 2 === 0).map(cheap) },
  );
  return cases;
}

let sink;
function batch(run, iterations) {
  for (let i = 0; i < iterations; i++) sink = run();
}
function validate(c) {
  const actual = c.run();
  if (c.check) c.check(actual);
  else assert.deepEqual(actual, c.expected, c.name);
}

const sizes = [256, 8192];
const results = [];
for (const size of sizes) {
  for (const c of makeCases(size)) {
    validate(c);
    const iterations = c.name.endsWith("/build") || c.name === "ordered/count"
      ? 5000 : Math.max(12, Math.ceil(80000 / size));
    batch(c.run, iterations);
    const samples = [];
    for (let r = 0; r < 5; r++) {
      sink = undefined;
      global.gc();
      const before = process.memoryUsage().heapUsed;
      const start = performance.now();
      batch(c.run, iterations);
      const ms = performance.now() - start;
      const after = process.memoryUsage().heapUsed;
      sink = undefined;
      global.gc();
      samples.push({ ms, preGCHeapDelta: after - before, postGCHeapDelta: process.memoryUsage().heapUsed - before });
    }
    validate(c);
    results.push({ name: c.name, size, iterations, samples });
  }
}

if (profileMode === "profile") {
  const cases = makeCases(8192);
  const selected = ["ordered/values", "ordered/entries", "ordered/reduce-cheap", "ordered/stats-cheap", "ordered/reduce-by", "factory/values", "lazy-chain/consume", "eager-chain/construct-and-execute"];
  for (const name of selected) {
    const c = cases.find(c => c.name === name);
    assert.ok(c);
    batch(c.run, 12);
    const session = new Session();
    session.connect();
    const post = (method, params = {}) => new Promise((ok, fail) => session.post(method, params, (error, result) => error ? fail(error) : ok(result)));
    await post("Profiler.enable");
    await post("HeapProfiler.enable");
    await post("HeapProfiler.startSampling", { samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    await post("Profiler.start");
    batch(c.run, 140);
    const { profile: cpu } = await post("Profiler.stop");
    const { profile: heap } = await post("HeapProfiler.stopSampling");
    session.disconnect();
    const path = `${output}.${name.replaceAll("/", "-")}`;
    await writeFile(`${path}.cpu.json`, JSON.stringify(cpu));
    await writeFile(`${path}.heap.json`, JSON.stringify(heap));
  }
}
await writeFile(output, JSON.stringify({ node: process.version, v8: process.versions.v8, platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model, dist, results }, null, 2) + "\n");
console.log(`EXECUTION_MEASURED ${output}`);
