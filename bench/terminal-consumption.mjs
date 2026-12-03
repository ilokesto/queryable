import assert from "node:assert/strict";
import { Session } from "node:inspector";
import { performance } from "node:perf_hooks";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, output] = process.argv.slice(2);
assert.ok(dist && output && global.gc);
const { createQueryable, createQuerySequence, SORT, LAZY, WHERE, MAP, LIMIT, VALUES, KEYS, COUNT, FIRST, REDUCE, ENTRIES } =
  await import(pathToFileURL(resolve(dist, "index.js")).href);
const results = [], profiles = [];
let sink;
const terminals = ["values", "keys", "count", "first", "reduce"];
const kinds = ["materialized", "factory", "record"];
const reducer = (n, v, k) => n + v + k.length;
function setup(size) {
  const rows = Array.from({ length: size }, (_, i) => [`k${i}`, i]);
  const record = createQueryable(Object.fromEntries(rows));
  return { rows, materialized: record[SORT](() => 0)[LAZY](), factory: createQuerySequence(() => rows), record: record[LAZY]() };
}
function callbacks(costly) {
  return {
    predicate: costly ? (v, k) => ((Math.imul(v, 31) ^ k.length) & 1) === 0 : v => v % 2 === 0,
    map: costly ? (v, k) => {
      let n = v;
      for (let i = 0; i < 40; i++) n = Math.imul(n ^ k.length, 31) >>> 0;
      return n;
    } : (v, k) => v + k.length,
  };
}
function query(source, stage, costly) {
  const { predicate, map } = callbacks(costly);
  if (stage === "plain") return source;
  if (stage === "map") return source[MAP](map);
  const q = source[WHERE](predicate)[MAP](map);
  return stage === "prefix" ? q[LIMIT](5) : q;
}
function finish(q, terminal) {
  switch (terminal) {
    case "values": return q[VALUES]();
    case "keys": return q[KEYS]();
    case "count": return q[COUNT]();
    case "first": return q[FIRST]();
    case "reduce": return q[REDUCE](reducer, 0);
  }
}
function oracle(rows, stage, costly, terminal) {
  const { predicate, map } = callbacks(costly);
  const result = [];
  for (const [k, v] of rows) {
    if ((stage === "fused" || stage === "prefix") && !predicate(v, k)) continue;
    result.push([k, stage === "plain" ? v : map(v, k)]);
    if (stage === "prefix" && result.length === 5 || terminal === "first") break;
  }
  switch (terminal) {
    case "values": return result.map(e => e[1]);
    case "keys": return result.map(e => e[0]);
    case "count": return result.length;
    case "first": return result[0]?.[1];
    case "reduce": return result.reduce((n, [k, v]) => reducer(n, v, k), 0);
  }
}
function batch(fn, units) { for (let i = 0; i < units; i++) sink = fn(); }
const cases = [128, 8192].flatMap(size => kinds.flatMap(kind => ["plain", "map", "fused", "prefix"].flatMap(stage =>
  (stage === "plain" ? [false] : [false, true]).flatMap(costly => terminals.map(terminal => ({ size, kind, stage, costly, terminal }))))));
for (const pass of [1, 2]) {
  const data = new Map([128, 8192].map(size => [size, setup(size)]));
  for (const c of pass === 1 ? cases : [...cases].reverse()) {
    const { size, kind, stage, costly, terminal } = c;
    const source = data.get(size);
    const q = query(source[kind], stage, costly);
    const fn = () => finish(q, terminal);
    const expected = oracle(source.rows, stage, costly, terminal);
    assert.deepEqual(fn(), expected);
    const units = Math.max(12, Math.ceil(40000 / size));
    batch(fn, units);
    const samples = [];
    for (let i = 0; i < 5; i++) {
      sink = undefined; global.gc();
      const before = process.memoryUsage().heapUsed;
      const start = performance.now();
      batch(fn, units);
      const ms = performance.now() - start;
      const after = process.memoryUsage().heapUsed;
      assert.deepEqual(sink, expected);
      sink = undefined; global.gc();
      samples.push({ ms, preGCHeapDelta: after - before, postGCHeapDelta: process.memoryUsage().heapUsed - before });
    }
    results.push({ ...c, pass, units, samples });
  }
  console.log(`TERMINAL_PASS ${pass}`);
}
for (const kind of kinds) for (const [stage, terminal] of [["fused", "values"], ["fused", "reduce"], ["fused", "count"], ["prefix", "keys"], ["fused", "keys"], ["fused", "first"]]) {
  const data = setup(8192);
  const q = query(data[kind], stage, false);
  const fn = () => finish(q, terminal);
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
  const stem = `${output}.${kind}.${stage}.${terminal}`;
  await writeFile(`${stem}.cpu.json`, JSON.stringify(cpu));
  await writeFile(`${stem}.heap.json`, JSON.stringify(heap));
  profiles.push({ kind, stage, terminal, stem });
}
// Independent callback traces across both consumption styles, including
// undefined as an emitted value, nested consumption and iterator cleanup.
const traces = {};
for (const terminal of terminals) {
  let closed = 0;
  const trace = [];
  const q = createQuerySequence(function* () {
    try { yield ["a", 1]; yield ["b", 2]; yield ["c", 3]; }
    finally { closed++; }
  })[WHERE]((v, k) => { trace.push(`where:${k}`); return v !== 2; })
    [MAP]((v, k) => { trace.push(`map:${k}`); return v === 1 ? undefined : v; });
  const actual = finish(q, terminal);
  const expected = { values: [undefined, 3], keys: ["a", "c"], count: 2, first: undefined, reduce: NaN }[terminal];
  assert.deepEqual(actual, expected);
  assert.equal(closed, 1);
  assert.deepEqual(trace, terminal === "first" ? ["where:a", "map:a"] : ["where:a", "map:a", "where:b", "where:c", "map:c"]);
  traces[terminal] = trace;
}
const failure = Symbol("callback"), cleanup = Symbol("cleanup");
let closed = 0;
const throwing = createQuerySequence(() => ({
  [Symbol.iterator]() {
    return { next() { return { done: false, value: ["a", 1] }; }, return() { closed++; throw cleanup; } };
  },
}))[MAP](v => v)[WHERE](Boolean);
assert.throws(() => throwing[REDUCE](() => { throw failure; }, 0), e => e === failure);
assert.equal(closed, 1);
assert.throws(() => throwing[FIRST](), e => e === cleanup);
assert.equal(closed, 2);
const live = createQueryable({ a: 1, b: 2 });
let nested = false;
const plan = live[LAZY]()[WHERE](Boolean)[MAP]((v, k) => {
  if (!nested && k === "a") {
    nested = true;
    live.b = 30;
    assert.deepEqual(plan[VALUES](), [1, 30]);
    nested = false;
  }
  return v;
});
assert.deepEqual(plan[VALUES](), [1, 30]);
assert.deepEqual(plan[VALUES](), [1, 30]);
const entries = plan[ENTRIES]();
entries[0][1] = 99;
assert.deepEqual(plan[ENTRIES](), [["a", 1], ["b", 30]]);
assert.deepEqual(plan[SORT]((a, b) => b - a)[VALUES](), [30, 1]);
await writeFile(output, JSON.stringify({ node: process.version, v8: process.versions.v8, results, profiles, contracts: { traces, cleanupCount: closed, liveReentry: true, ownership: true, barrier: true } }, null, 2) + "\n");
console.log(`TERMINAL_MEASURED ${output}`);
