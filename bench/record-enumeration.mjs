import assert from "node:assert/strict";
import { Session } from "node:inspector";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import os from "node:os";

const [dist, output] = process.argv.slice(2);
assert.ok(dist && output && global.gc, "node --expose-gc bench/record-enumeration.mjs DIST OUTPUT");
const { createQueryable, LAZY, WHERE, MAP, LIMIT, ENTRIES, VALUES, FIRST, COUNT, iterateEntries } =
  await import(pathToFileURL(resolve(dist, "index.js")).href);

const input = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, i]));
const keep = n => n % 2 === 0;
const project = n => n * 2;
let sink;
const batch = (run, iterations) => { for (let i = 0; i < iterations; i++) sink = run(); };
function nativePrefix(record) {
  const result = [];
  for (const key in record) {
    if (Object.hasOwn(record, key)) {
      const v = record[key];
      if (keep(v)) {
        result.push([key, project(v)]);
        if (result.length === 5) break;
      }
    }
  }
  return result;
}
function nativeKeysPrefix(record) {
  const result = [];
  const keys = Object.keys(record);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (Object.hasOwn(record, key)) {
      const v = record[key];
      if (keep(v)) {
        result.push([key, project(v)]);
        if (result.length === 5) break;
      }
    }
  }
  return result;
}
function cases(size) {
  const inputRecord = input(size);
  const record = createQueryable(inputRecord);
  const lazy = record[LAZY]();
  const chain = lazy[WHERE](keep)[MAP](project);
  const full = Object.entries(record).filter(e => keep(e[1])).map(([k, v]) => [k, project(v)]);
  const prefix = full.slice(0, 5);
  return [
    ["key-snapshot", () => Object.keys(record), Object.keys(record)],
    ["native-prefix-for-in", () => nativePrefix(record), prefix],
    ["native-prefix-keys", () => nativeKeysPrefix(record), prefix],
    ["first-pull", () => { const it = iterateEntries(lazy)[Symbol.iterator](); try { return it.next().value; } finally { it.return?.(); } }, ["k0", 0]],
    ["first", () => lazy[FIRST](), 0],
    ["count", () => lazy[COUNT](), size],
    ["short-prefix", () => chain[LIMIT](5)[ENTRIES](), prefix],
    ["short-full", () => chain[ENTRIES](), full],
    ["values", () => lazy[VALUES](), Object.values(record)],
    ["end-to-end-prefix", () => createQueryable(inputRecord)[LAZY]()[WHERE](keep)[MAP](project)[LIMIT](5)[ENTRIES](), prefix],
  ].map(([name, run, expected]) => ({ name, run, expected }));
}
// Edge probes use the current public implementation; candidates are compared
// against these exact traces rather than redefining the baseline semantics.
function contracts() {
  const results = {};
  const result = (name, action) => {
    try { results[name] = action(); } catch (error) { results[name] = { error: String(error) }; }
  };
  result("dynamic", () => {
    const q = createQueryable({ a: 1, b: 2, c: 3 });
    const trace = [];
    const lazy = q[LAZY]()[MAP]((v, k) => {
      trace.push(k);
      if (k === "a") { delete q.b; q.d = 4; q.c = 30; }
      return v;
    });
    const first = lazy[ENTRIES](), second = lazy[ENTRIES]();
    return { first, second, trace };
  });
  result("enumerability", () => {
    const q = createQueryable({ a: 1, b: 2, c: 3 });
    return q[LAZY]()[MAP]((v, k) => {
      if (k === "a") Object.defineProperty(q, "b", { enumerable: false });
      return v;
    })[ENTRIES]();
  });
  result("inherited-becomes-own", () => {
    const q = createQueryable({ a: 1, c: 3 });
    const original = Object.getPrototypeOf(q);
    const proto = Object.create(original);
    Object.defineProperty(proto, "b", { value: 2, enumerable: true, writable: true });
    Object.setPrototypeOf(q, proto);
    return q[LAZY]()[MAP]((v, k) => {
      if (k === "a") q.b = 20;
      return v;
    })[ENTRIES]();
  });
  result("ordering-getters-short-circuit", () => {
    const q = createQueryable(Object.fromEntries([["10", 10], ["2", 2], ["__proto__", 3], ["b", 4]]));
    const trace = [];
    Object.defineProperty(q, "b", { enumerable: true, configurable: true, get() { trace.push("b"); throw new Error("late"); } });
    const prefix = q[LAZY]()[LIMIT](3)[ENTRIES]();
    const late = [];
    try { q[LAZY]()[ENTRIES](); } catch (error) { late.push(error.message); }
    return { prefix, trace, late };
  });
  result("reentry", () => {
    const q = createQueryable({ a: 1, b: 2 });
    let nested = false;
    const trace = [];
    const lazy = q[LAZY]()[MAP]((v, k) => {
      trace.push(`${nested ? "inner" : "outer"}:${k}`);
      if (!nested && k === "a") { nested = true; lazy[VALUES](); nested = false; }
      return v;
    });
    return { value: lazy[VALUES](), trace };
  });
  return results;
}
const results = [];
for (const size of [64, 2048, 16384]) {
  for (const c of cases(size)) {
    assert.deepEqual(c.run(), c.expected, c.name);
    const iterations = Math.max(12, Math.ceil(160000 / size));
    batch(c.run, iterations);
    const samples = [];
    for (let i = 0; i < 5; i++) {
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
    assert.deepEqual(c.run(), c.expected, c.name);
    results.push({ size, name: c.name, iterations, samples });
  }
}
for (const name of ["first-pull", "native-prefix-for-in", "native-prefix-keys", "short-prefix", "short-full"]) {
  const c = cases(16384).find(c => c.name === name);
  const session = new Session();
  session.connect();
  const post = (method, params = {}) => new Promise((ok, fail) => session.post(method, params, (err, ret) => err ? fail(err) : ok(ret)));
  batch(c.run, 20);
  await post("Profiler.enable");
  await post("HeapProfiler.enable");
  await post("HeapProfiler.startSampling", { samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  await post("Profiler.start");
  batch(c.run, 150);
  const { profile: cpu } = await post("Profiler.stop");
  const { profile: heap } = await post("HeapProfiler.stopSampling");
  session.disconnect();
  await writeFile(`${output}.${name}.cpu.json`, JSON.stringify(cpu));
  await writeFile(`${output}.${name}.heap.json`, JSON.stringify(heap));
}
await writeFile(output, JSON.stringify({ node: process.version, v8: process.versions.v8, arch: process.arch, cpu: os.cpus()[0]?.model, dist, contracts: contracts(), results }, null, 2) + "\n");
console.log(`RECORD_MEASURED ${output}`);
