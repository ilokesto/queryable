import assert from "node:assert/strict";
import { Session } from "node:inspector";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import { gzipSync } from "node:zlib";
import { build, version as esbuildVersion } from "esbuild";
import * as R from "remeda";

const [dist, output] = process.argv.slice(2);
assert.ok(dist && output && global.gc, "node --expose-gc bench/array-source.mjs DIST OUTPUT");
const baseUrl = pathToFileURL(resolve(dist, "index.js")).href;
const {
  createQuerySequence, createQueryable, WHERE, MAP, LIMIT, ENTRIES, LAZY, SORT, FIRST, VALUES, iterateEntries,
} = await import(baseUrl);
const { createArraySequencePrototype } = await import(pathToFileURL(resolve(dist, "sync.js")).href);
const implementations = ["native-index", "remeda-pairs", "factory", "materialized", "prototype"];
const ordinal = values => Array.from({ length: values.length }, (_, i) => [String(i), values[i]]);
const keep = v => v === undefined || v % 2 === 0;
const project = (v, key) => v === undefined ? undefined : v * 2 + key.length;
const input = (size, sparse) => {
  const data = Array.from({ length: size }, (_, i) => i);
  if (sparse) for (let i = 1; i < size; i += 4) delete data[i];
  return data;
};
const factory = values => createQuerySequence(function* () {
  for (const [index, value] of values.entries()) yield [String(index), value];
});
function make(name, values) {
  switch (name) {
    case "native-index": return values;
    case "remeda-pairs": return ordinal(values);
    case "factory": return factory(values);
    case "materialized": return createQueryable(Object.fromEntries(ordinal(values)))[SORT](() => 0)[LAZY]();
    case "prototype": return createArraySequencePrototype(values);
  }
}
function run(name, source, prefix, test = keep, map = project) {
  if (name === "native-index") {
    const result = [];
    for (let i = 0; i < source.length; i++) {
      const key = String(i), value = source[i];
      if (test(value, key)) {
        result.push([key, map(value, key)]);
        if (prefix && result.length === 5) break;
      }
    }
    return result;
  }
  if (name === "remeda-pairs") {
    const stages = [R.filter(([key, value]) => test(value, key)), R.map(([key, value]) => [key, map(value, key)])];
    return R.pipe(source, ...stages, ...(prefix ? [R.take(5)] : []));
  }
  let query = source[WHERE](test)[MAP](map);
  if (prefix) query = query[LIMIT](5);
  return query[ENTRIES]();
}
let sink;
function batch(run, n) { for (let i = 0; i < n; i++) sink = run(); }
function measure(run, units, expected, check = value => assert.deepEqual(value, expected)) {
  check(run());
  batch(run, units);
  const samples = [];
  for (let i = 0; i < 5; i++) {
    sink = undefined;
    global.gc();
    const before = process.memoryUsage().heapUsed;
    const start = performance.now();
    batch(run, units);
    const ms = performance.now() - start;
    const after = process.memoryUsage().heapUsed;
    check(sink);
    sink = undefined;
    global.gc();
    samples.push({ ms, preGCHeapDelta: after - before, postGCHeapDelta: process.memoryUsage().heapUsed - before });
  }
  return samples;
}
const results = [];
// Two reverse-order passes across independent candidate/control boundaries.
const workloads = [128, 8192].flatMap(size => [false, true].flatMap(sparse =>
  implementations.flatMap(name => ["construct", "first-pull", "prefix-prepared", "full-prepared", "prefix-end-to-end", "full-end-to-end"].map(workload => ({ size, sparse, name, workload })))));
for (const pass of [1, 2]) {
  for (const c of pass === 1 ? workloads : [...workloads].reverse()) {
    const { name, size, sparse, workload } = c;
    const data = input(size, sparse);
    const source = make(name, data);
    const units = Math.max(12, Math.ceil(100000 / size));
    let task, expected, check;
    const trace = [];
    let resultCount;
    if (workload === "construct") {
      task = () => make(name, data);
      check = value => {
        if (name === "native-index") assert.equal(value, data);
        else if (name === "remeda-pairs") assert.deepEqual(value, ordinal(data));
        else assert.equal(value[FIRST](), data[0]);
      };
    } else if (workload === "first-pull") {
      task = () => {
        if (name === "native-index") return [String(0), source[0]];
        if (name === "remeda-pairs") return source[0];
        const iterator = iterateEntries(source)[Symbol.iterator]();
        try { return iterator.next().value; } finally { iterator.return?.(); }
      };
      expected = ["0", data[0]];
    } else {
      const prefix = workload.startsWith("prefix");
      const full = ordinal(data).filter(([_, v]) => keep(v)).map(([k, v]) => [k, project(v, k)]);
      expected = prefix ? full.slice(0, 5) : full;
      const actual = run(name, source, prefix, (v, k) => { trace.push(["filter", k]); return keep(v); }, (v, k) => { trace.push(["map", k]); return project(v, k); });
      assert.deepEqual(actual, expected);
      // These dense/sparse inputs explicitly treat holes as undefined.
      assert.deepEqual(trace, (() => {
        const expectedTrace = [];
        let matches = 0;
        for (const [k, v] of ordinal(data)) {
          expectedTrace.push(["filter", k]);
          if (keep(v)) {
            expectedTrace.push(["map", k]);
            if (prefix && ++matches === 5) break;
          }
        }
        return expectedTrace;
      })());
      task = () => run(name, workload.endsWith("end-to-end") ? make(name, data) : source, prefix);
      resultCount = expected.length;
    }
    const samples = measure(task, units, expected, check);
    results.push({ ...c, pass, units, resultCount, callbackCounts: [trace.filter(x => x[0] === "filter").length, trace.filter(x => x[0] === "map").length], samples });
  }
  console.log(`ARRAY_PASS ${pass}`);
}

// Measure the actual emitted prototype and factory using the same shared class.
const profiles = {};
for (const name of ["factory", "prototype", "materialized"]) {
  const source = make(name, input(8192, false));
  const task = () => run(name, source, false);
  batch(task, 16);
  const session = new Session();
  session.connect();
  const post = (method, params = {}) => new Promise((ok, fail) => session.post(method, params, (err, result) => err ? fail(err) : ok(result)));
  await post("Profiler.enable");
  await post("HeapProfiler.enable");
  await post("HeapProfiler.startSampling", { samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  await post("Profiler.start");
  batch(task, 150);
  const { profile: cpu } = await post("Profiler.stop");
  const { profile: heap } = await post("HeapProfiler.stopSampling");
  session.disconnect();
  await writeFile(`${output}.${name}.cpu.json`, JSON.stringify(cpu));
  await writeFile(`${output}.${name}.heap.json`, JSON.stringify(heap));
}
for (const name of ["factory", "prototype"]) {
  const source = name === "factory"
    ? `import {createQuerySequence,MAP,VALUES} from "./index.js"; export const run=input=>createQuerySequence(function*(){for(const [i,v] of input.entries())yield [String(i),v]})[MAP](v=>v)[VALUES]();`
    : `import {createArraySequencePrototype} from "./sync.js"; import {MAP,VALUES} from "./index.js"; export const run=input=>createArraySequencePrototype(input)[MAP](v=>v)[VALUES]();`;
  const bundled = await build({ absWorkingDir: resolve(dist), stdin: { contents: source, resolveDir: resolve(dist), sourcefile: `${name}.mjs` },
    bundle: true, platform: "browser", target: "es2023", format: "esm", minify: true, treeShaking: true, legalComments: "none", write: false, metafile: true });
  const bytes = bundled.outputFiles[0].contents;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(bytes).toString("base64")}`);
  assert.deepEqual(mod.run([1, 2]), [1, 2]);
  profiles[name] = { minifiedBytes: bytes.byteLength, gzipBytes: gzipSync(bytes, { level: 9 }).byteLength, esbuild: esbuildVersion };
}
await writeFile(output, JSON.stringify({ node: process.version, v8: process.versions.v8, dist, results, bundles: profiles }, null, 2) + "\n");
console.log(`ARRAY_MEASURED ${output}`);
