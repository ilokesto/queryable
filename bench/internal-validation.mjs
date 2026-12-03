import assert from "node:assert/strict";
import { Session } from "node:inspector";
import { performance } from "node:perf_hooks";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, output] = process.argv.slice(2);
assert.ok(dist && output && global.gc);
const { createQueryable, createQuerySequence, SORT, LAZY, CONCAT, FLAT_MAP, ZIP, MAP, WHERE, LIMIT, ENTRIES, VALUES, COUNT, DuplicateKeyError } =
  await import(pathToFileURL(resolve(dist, "index.js")).href);
const { managedEntries } = await import(pathToFileURL(resolve(dist, "combine.js")).href);
const { checkedEntries } = await import(pathToFileURL(resolve(dist, "entries.js")).href);
const results = [], profiles = [];
let sink;
const names = ["native", "managed", "checked", "factory-error", "factory-first", "factory-last", "sequence", "record", "concat", "flat-map", "zip"];
function sources(size) {
  const rows = Array.from({ length: size }, (_, i) => [`k${i}`, i]);
  const record = createQueryable(Object.fromEntries(rows));
  const seq = record[SORT](() => 0)[LAZY]();
  return { rows, record, seq, query: {
    "factory-error": createQuerySequence(() => rows),
    "factory-first": createQuerySequence(() => rows, { duplicateKeys: "first" }),
    "factory-last": createQuerySequence(() => rows, { duplicateKeys: "last" }),
    sequence: seq, record: record[LAZY](),
    concat: seq[CONCAT]([]),
    "flat-map": seq[FLAT_MAP]((v, k) => [[k, v]]),
    zip: seq[ZIP]()[MAP](([v]) => v),
  } };
}
function run(name, data, prefix) {
  if (data.query[name]) {
    let q = data.query[name][WHERE](v => v % 2 === 0)[MAP](v => v + 1);
    if (prefix) q = q[LIMIT](5);
    return q[ENTRIES]();
  }
  const source = name === "native" ? data.rows : name === "managed" ? managedEntries(() => data.rows) : checkedEntries(() => managedEntries(() => data.rows), "error");
  const result = [];
  for (const [k, v] of source) {
    if (v % 2 === 0) {
      result.push([k, v + 1]);
      if (prefix && result.length === 5) break;
    }
  }
  return result;
}
function batch(fn, n) { for (let i = 0; i < n; i++) sink = fn(); }
for (const pass of [1, 2]) for (const size of [128, 8192]) {
  const data = sources(size);
  for (const name of pass === 1 ? names : [...names].reverse()) for (const prefix of [true, false]) {
    const fn = () => run(name, data, prefix);
    const expected = data.rows.filter(([, v]) => v % 2 === 0).map(([k, v]) => [k, v + 1]).slice(0, prefix ? 5 : size);
    assert.deepEqual(fn(), expected);
    const units = Math.max(12, Math.ceil(100000 / size)), samples = [];
    batch(fn, units);
    for (let i = 0; i < 5; i++) {
      sink = undefined;
      global.gc();
      const before = process.memoryUsage().heapUsed;
      const start = performance.now();
      batch(fn, units);
      const ms = performance.now() - start;
      const beforeGC = process.memoryUsage().heapUsed;
      assert.deepEqual(sink, expected);
      sink = undefined;
      global.gc();
      samples.push({ ms, preGCHeapDelta: beforeGC - before, postGCHeapDelta: process.memoryUsage().heapUsed - before });
    }
    results.push({ pass, size, name, prefix, units, samples });
  }
}
const data = sources(8192);
for (const pass of [1, 2]) for (const name of pass === 1 ? names : [...names].reverse()) {
  const fn = () => run(name, data, false);
  batch(fn, 16);
  const session = new Session();
  session.connect();
  const post = (method, params = {}) => new Promise((ok, fail) => session.post(method, params, (err, res) => err ? fail(err) : ok(res)));
  await post("Profiler.enable");
  await post("HeapProfiler.enable");
  await post("HeapProfiler.startSampling", { samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  await post("Profiler.start");
  batch(fn, 100);
  const { profile: cpu } = await post("Profiler.stop");
  const { profile: heap } = await post("HeapProfiler.stopSampling");
  session.disconnect();
  const stem = `${output}.${pass}.${name}`;
  await writeFile(`${stem}.cpu.json`, JSON.stringify(cpu));
  await writeFile(`${stem}.heap.json`, JSON.stringify(heap));
  profiles.push({ pass, name, stem });
}
// Pair of individually valid inputs is not structurally unique after CONCAT.
const a = createQueryable({ a: undefined, b: 2 })[LAZY]();
const b = createQueryable({ a: 3, c: 4 });
assert.throws(() => a[CONCAT]([b])[COUNT](), DuplicateKeyError);
assert.deepEqual(a[CONCAT]([b], { duplicateKeys: "first" })[ENTRIES](), [["a", undefined], ["b", 2], ["c", 4]]);
assert.deepEqual(a[CONCAT]([b], { duplicateKeys: "last" })[ENTRIES](), [["a", 3], ["b", 2], ["c", 4]]);
assert.throws(() => a[FLAT_MAP](v => [["same", v]])[VALUES](), DuplicateKeyError);
assert.throws(() => a[FLAT_MAP](() => [[1, 2]])[VALUES](), TypeError);
const original = Symbol("original failure"), cleanup = Symbol("cleanup failure");
let closed = 0;
const custom = createQuerySequence(() => ({ [Symbol.iterator]() {
  const row = ["a", 1]; let i = 0;
  return { next() {
    if (i++ === 0) return { value: row, done: false };
    row[1] = 99; throw original;
  }, return() { closed++; throw cleanup; } };
} }));
assert.throws(() => custom[VALUES](), e => e === original);
assert.equal(closed, 1);
assert.throws(() => custom[MAP](() => { throw original; })[VALUES](), e => e === original);
assert.equal(closed, 2);
const reused = ["a", undefined];
const reuse = createQuerySequence(function* () { yield reused; reused[0] = "b"; reused[1] = 2; yield reused; });
assert.deepEqual(reuse[ENTRIES](), [["a", undefined], ["b", 2]]);
// ZIP uses the receiver's private dispatch symbol at runtime. A caller can
// create a structurally branded record with its own override via reflection;
// the existing collision boundary rejects duplicates rather than leaking them.
const receiver = createQueryable({ a: 1 })[LAZY]();
const iterate = Object.getOwnPropertySymbols(Object.getPrototypeOf(receiver)).find(s => s.description === "iterate");
assert.ok(iterate);
Object.defineProperty(receiver, iterate, { value: () => [["duplicate", 1], ["duplicate", 2]] });
assert.throws(() => receiver[ZIP]()[VALUES](), DuplicateKeyError);
await writeFile(output, JSON.stringify({ node: process.version, v8: process.versions.v8, results, profiles, contracts: { duplicatePolicies: true, malformed: true, originalFailure: true, closed, reusedTuple: true, zipReflectiveReceiverRejected: true } }, null, 2) + "\n");
console.log(`VALIDATION_MEASURED ${output}`);
