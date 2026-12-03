import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { Session } from "node:inspector";
import os from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";

// Run sequentially on independent builds. No performance assertions.
const [dist, output, profileMode] = process.argv.slice(2);
assert.ok(dist && output, "node --expose-gc bench/pick-wide.mjs DIST OUTPUT [profile]");
assert.equal(typeof global.gc, "function");
const { createQueryable, SORT, LAZY, PICK, ENTRIES } = await import(pathToFileURL(resolve(dist, "index.js")).href);
const rows = [128, 2048, 16384];
const ratios = [0, 0.002, 0.1, 0.5, 1];
const results = [];
const sentinel = Symbol("pick missing");

function sourceData(size) {
  const keys = Array.from({ length: size }, (_, i) => `k${i}`);
  keys[0] = "__proto__";
  keys[1] = "constructor";
  const entries = keys.map((key, i) => [key, i % 17 === 0 ? undefined : i]);
  return { keys, entries };
}

function requestedKeys(keys, ratio, noise) {
  const count = ratio === 0 ? 0 : Math.max(1, Math.floor(keys.length * ratio));
  const wanted = keys.slice(0, count).reverse();
  if (noise) {
    for (let i = 0; i < Math.max(1, Math.ceil(count / 5)); i++) {
      wanted.push(`absent${i}`);
      if (count > 0) wanted.push(wanted[i % count]);
    }
  }
  return wanted;
}

function expected(entries, keys) {
  const values = new Map(entries);
  const selected = [];
  for (const key of new Set(keys)) if (values.has(key)) selected.push([key, values.get(key)]);
  return selected;
}

function prepareBaseline(keys) {
  return { requested: new Set(keys), matched: new Map() };
}
function consumeBaseline(state, entries) {
  for (const [key, value] of entries) if (state.requested.has(key)) state.matched.set(key, value);
}
function emitBaseline(state, keys) {
  const result = [];
  for (const key of keys) if (state.matched.has(key)) {
    result.push([key, state.matched.get(key)]);
    state.matched.delete(key);
  }
  return result;
}
function prepareMap(keys) {
  const slots = new Map();
  for (const key of keys) slots.set(key, sentinel);
  return slots;
}
function consumeMap(slots, entries) {
  for (const [key, value] of entries) if (slots.has(key)) slots.set(key, value);
}
function emitMap(slots) {
  const result = [];
  for (const [key, value] of slots) if (value !== sentinel) result.push([key, value]);
  return result;
}

function phases(entries, keys, expectedResult, iterations) {
  const variants = [
    ["set+map", prepareBaseline, consumeBaseline, emitBaseline],
    ["single-map", prepareMap, consumeMap, emitMap],
  ];
  return variants.map(([name, prepare, consume, emit]) => {
    const initial = prepare(keys);
    consume(initial, entries);
    assert.deepEqual(emit(initial, keys), expectedResult);
    const samples = [];
    for (let round = 0; round < 5; round++) {
      let preparation = 0, scanning = 0, emission = 0;
      for (let i = 0; i < iterations; i++) {
        const t0 = performance.now();
        const state = prepare(keys);
        const t1 = performance.now();
        consume(state, entries);
        const t2 = performance.now();
        const result = emit(state, keys);
        const t3 = performance.now();
        assert.equal(result.length, expectedResult.length);
        preparation += t1 - t0;
        scanning += t2 - t1;
        emission += t3 - t2;
      }
      samples.push({ preparation, scanning, emission });
    }
    return { name, samples };
  });
}

let checksum = 0;
function runBatch(query, keys, iterations) {
  for (let i = 0; i < iterations; i++) {
    const data = query[PICK](...keys)[ENTRIES]();
    checksum += data.length;
  }
}

const profile = profileMode === "profile" || profileMode === "profile-narrow";
if (profile) {
  const session = new Session();
  session.connect();
  const post = (method, params = {}) => new Promise((ok, fail) => session.post(method, params, (error, result) => error ? fail(error) : ok(result)));
  const { entries, keys } = sourceData(16384);
  const query = createQueryable(Object.fromEntries(entries))[SORT](() => 0)[LAZY]();
  const wanted = requestedKeys(keys, profileMode === "profile-narrow" ? 0.002 : 1, true);
  runBatch(query, wanted, 15);
  await post("Profiler.enable");
  await post("HeapProfiler.enable");
  await post("HeapProfiler.startSampling", { samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  await post("Profiler.start");
  runBatch(query, wanted, 150);
  const { profile: cpu } = await post("Profiler.stop");
  const { profile: heap } = await post("HeapProfiler.stopSampling");
  session.disconnect();
  await writeFile(`${output}.cpu.json`, JSON.stringify(cpu));
  await writeFile(`${output}.heap.json`, JSON.stringify(heap));
  if (profileMode === "profile-narrow") {
    console.log(`PICK_PROFILED ${output}`);
    process.exit(0);
  }
}

for (const size of rows) {
  const { entries, keys } = sourceData(size);
  const eager = createQueryable(Object.fromEntries(entries))[SORT](() => 0);
  for (const ratio of ratios) {
    for (const noise of [false, true]) {
      const wanted = requestedKeys(keys, ratio, noise);
      const oracle = expected(entries, wanted);
      const iterations = Math.max(8, Math.ceil(200000 / size));
      const phaseResults = phases(entries, wanted, oracle, Math.min(50, iterations));
      for (const [mode, query] of [["eager", eager], ["lazy", eager[LAZY]()]]) {
        assert.deepEqual(query[PICK](...wanted)[ENTRIES](), oracle);
        assert.deepEqual(query[PICK](...wanted)[ENTRIES](), oracle);
        runBatch(query, wanted, iterations);
        const samples = [];
        for (let round = 0; round < 5; round++) {
          global.gc();
          const before = process.memoryUsage().heapUsed;
          const start = performance.now();
          runBatch(query, wanted, iterations);
          const ms = performance.now() - start;
          const after = process.memoryUsage().heapUsed;
          global.gc();
          samples.push({ ms, heapDeltaBeforeGC: after - before, retainedAfterGC: process.memoryUsage().heapUsed - before });
        }
        results.push({ size, ratio, noise, mode, requested: wanted.length, selected: oracle.length, iterations, samples });
      }
      results.push({ size, ratio, noise, phaseResults });
    }
  }
}
await writeFile(output, JSON.stringify({ node: process.version, v8: process.versions.v8, platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model, dist, checksum, results }, null, 2) + "\n");
console.log(`PICK_MEASURED ${output}`);
