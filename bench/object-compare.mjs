import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import os from "node:os";
import * as R from "remeda";
import lodash from "lodash";
import { createQueryable, WHERE, MAP, LAZY, LIMIT, ENTRIES, TO_OBJECT } from "../dist/index.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = fileURLToPath(import.meta.url);
const names = ["native-loop", "native-entries", "remeda-object", "lodash-object", "queryable-eager", "queryable-lazy"];
const queryable = name => name.startsWith("queryable-");
const options = { sizes: [100, 10000], rounds: 7, warmups: 4, passes: 2 };
const cases = options.sizes.flatMap(size => ["cheap", "costly"].flatMap(cost =>
  ["full", "prefix"].flatMap(consumption => ["object", "entries"].flatMap(output =>
    ["prepared", "end-to-end"].flatMap(boundary =>
      names.map(name => ({ size, cost, consumption, output, boundary, name })))))));

function setOwn(object, key, value) {
  if (key === "__proto__") {
    Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true });
  } else {
    object[key] = value;
  }
}
function predicate(value, key) {
  return value === undefined || (value % 10 >= 5 && key !== "ignored");
}
function mapper(value, key, cost) {
  if (value === undefined) return undefined;
  let n = value * 2 + key.length;
  if (cost === "costly") for (let i = 0; i < 32; i++) n = Math.imul(n ^ i, 0x45d9f3b);
  return n;
}
function resultFromEntries(entries, output) {
  return output === "entries" ? entries : Object.fromEntries(entries);
}
function execute(source, c, test, map) {
  const prefix = c.consumption === "prefix";
  if (queryable(c.name)) {
    let q = c.name === "queryable-lazy" ? source[LAZY]() : source;
    q = q[WHERE](test)[MAP](map);
    if (prefix) q = q[LIMIT](5);
    return c.output === "entries" ? q[ENTRIES]() : q[TO_OBJECT]();
  }
  if (c.name === "native-loop") {
    if (c.output === "object") {
      const out = {};
      let count = 0;
      for (const key in source) {
        if (!Object.hasOwn(source, key)) continue;
        const value = source[key];
        if (test(value, key)) {
          setOwn(out, key, map(value, key));
          if (prefix && ++count === 5) break;
        }
      }
      return out;
    }
    const out = [];
    for (const key in source) {
      if (!Object.hasOwn(source, key)) continue;
      const value = source[key];
      if (test(value, key)) {
        out.push([key, map(value, key)]);
        if (prefix && out.length === 5) break;
      }
    }
    return out;
  }
  if (c.name === "native-entries") {
    const out = Object.entries(source).filter(e => test(e[1], e[0])).map(e => [e[0], map(e[1], e[0])]);
    return resultFromEntries(prefix ? out.slice(0, 5) : out, c.output);
  }
  const library = c.name === "remeda-object" ? R : lodash;
  const out = library.mapValues(library.pickBy(source, test), map);
  if (!prefix && c.output === "object") return out;
  const entries = Object.entries(out);
  return resultFromEntries(prefix ? entries.slice(0, 5) : entries, c.output);
}
function oracle(input, c) {
  const selected = [];
  for (const key of Object.keys(input)) {
    if (predicate(input[key], key)) {
      selected.push([key, mapper(input[key], key, c.cost)]);
      if (c.consumption === "prefix" && selected.length === 5) break;
    }
  }
  return resultFromEntries(selected, c.output);
}
function prepare(input, name) {
  return queryable(name) ? createQueryable(input) : input;
}
function traceRun(input, c) {
  const trace = [];
  const counts = [0, 0];
  const out = execute(prepare(input, c.name), c, (v, k) => {
    counts[0]++;
    trace.push(["where", k, v]);
    return predicate(v, k);
  }, (v, k) => {
    counts[1]++;
    trace.push(["map", k, v]);
    return mapper(v, k, c.cost);
  });
  return { out, counts, trace };
}
function assertResult(result, expected, output) {
  assert.deepEqual(result, expected);
  if (output === "object") assert.deepEqual(Object.keys(result), Object.keys(expected));
}
function stats(samples) {
  const ordered = [...samples].sort((a, b) => a - b);
  const average = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { median: ordered[Math.floor(ordered.length / 2)], min: ordered[0], max: ordered.at(-1),
    standardDeviation: Math.sqrt(samples.reduce((s, x) => s + (x - average) ** 2, 0) / samples.length) };
}
function measure(c) {
  const input = Object.fromEntries(Array.from({ length: c.size }, (_, i) => [`row${i}`, i]));
  const expected = oracle(input, c);
  const probe = traceRun(input, c);
  assertResult(probe.out, expected, c.output);
  const prepared = c.boundary === "prepared" ? prepare(input, c.name) : undefined;
  const test = predicate;
  const map = (v, k) => mapper(v, k, c.cost);
  const run = () => execute(prepared ?? prepare(input, c.name), c, test, map);
  const units = c.size === 100 ? 100 : 5;
  const retained = new Array(units);
  const batch = () => { for (let i = 0; i < units; i++) retained[i] = run(); };
  for (let i = 0; i < options.warmups; i++) { batch(); retained.fill(undefined); }
  const timeUs = [], retainedHeapBytes = [];
  for (let i = 0; i < options.rounds; i++) {
    global.gc();
    const start = performance.now();
    batch();
    timeUs.push((performance.now() - start) * 1000 / units);
    assertResult(retained.at(-1), expected, c.output);
    retained.fill(undefined);
  }
  for (let i = 0; i < options.rounds; i++) {
    global.gc();
    const before = process.memoryUsage().heapUsed;
    batch();
    global.gc();
    retainedHeapBytes.push((process.memoryUsage().heapUsed - before) / units);
    assertResult(retained.at(-1), expected, c.output);
    retained.fill(undefined);
  }
  return { ...c, units, validated: true, resultCount: c.output === "entries" ? expected.length : Object.keys(expected).length,
    callbackCounts: probe.counts, callbackTraceSha256: createHash("sha256").update(JSON.stringify(probe.trace)).digest("hex"),
    callbackTracePrefix: probe.trace.slice(0, 12), timeUs, timeStats: stats(timeUs), retainedHeapBytes, retainedHeapStats: stats(retainedHeapBytes) };
}
function edgeProbes() {
  const input = Object.fromEntries([["10", 15], ["2", 25], ["__proto__", 35], ["constructor", 45], ["toString", 55], ["missingValue", undefined], ["repeat", 1], ["repeat", 65]]);
  return names.map(name => {
    const c = { name, cost: "cheap", output: "entries", consumption: "full" };
    const expected = oracle(input, c);
    const result = traceRun(input, c);
    const mutation = { a: 5, b: 6, c: 7 };
    const source = prepare(mutation, name);
    const mutationTrace = [];
    const mutated = execute(source, c, (v, k) => {
      mutationTrace.push(k);
      if (k === "a") { delete source.b; source.d = 8; }
      return true;
    }, (v, k) => [k, v]);
    return { name, expected: expected.map(([k, v]) => [k, v === undefined ? { storedUndefined: true } : v]),
      actual: result.out.map(([k, v]) => [k, v === undefined ? { storedUndefined: true } : v]),
      equivalent: JSON.stringify(result.out) === JSON.stringify(expected),
      mutationTrace, mutated };
  });
}

assert.equal(typeof global.gc, "function");
const [output, child] = process.argv.slice(2);
if (output === "--child") {
  console.log(JSON.stringify(measure(cases[Number(child)])));
} else {
  assert.ok(output, "node --expose-gc bench/object-compare.mjs OUTPUT");
  const results = [];
  const indices = cases.map((_, i) => i);
  const start = performance.now();
  const edges = edgeProbes();
  for (let pass = 0; pass < options.passes; pass++) {
    const order = pass === 0 ? indices : [...indices].reverse();
    for (const [position, index] of order.entries()) {
      const result = execFileSync(process.execPath, ["--expose-gc", script, "--child", String(index)], { encoding: "utf8", timeout: 60000, maxBuffer: 1024 * 1024 });
      results.push({ pass: pass + 1, position, ...JSON.parse(result) });
    }
    console.log(`OBJECT_PASS ${pass + 1} ${order.length}`);
  }
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const remeda = JSON.parse(await readFile(new URL("../node_modules/remeda/package.json", import.meta.url), "utf8"));
  const sha = file => readFile(new URL(file, import.meta.url)).then(bytes => createHash("sha256").update(bytes).digest("hex"));
  await writeFile(output, JSON.stringify({
    options, node: process.version, v8: process.versions.v8, platform: process.platform, arch: process.arch,
    cpu: os.cpus()[0]?.model, pnpm: pkg.packageManager, queryable: pkg.version, remeda: remeda.version, lodash: lodash.VERSION,
    revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    hashes: { harness: await sha("./object-compare.mjs"), sync: await sha("../dist/sync.js"), lock: await sha("../pnpm-lock.yaml") },
    elapsedMs: performance.now() - start, edges, results,
  }, null, 2) + "\n");
  console.log(`OBJECT_MEASURED ${output}`);
}
