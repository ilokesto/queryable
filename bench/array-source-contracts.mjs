import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const dist = resolve(process.argv[2]);
const { createQuerySequence, MAP, ENTRIES, VALUES, FIRST, LIMIT, iterateEntries, DuplicateKeyError } =
  await import(pathToFileURL(resolve(dist, "index.js")).href);
const { createArraySequencePrototype } = await import(pathToFileURL(resolve(dist, "sync.js")).href);
const factory = values => createQuerySequence(function* () {
  for (const [index, value] of values.entries()) yield [String(index), value];
});
const cases = {};
for (const [name, make] of [["factory", factory], ["prototype", createArraySequencePrototype]]) {
  const values = [1, 2, 3];
  const query = make(values);
  let first = true;
  const source = query[MAP]((v, key) => {
    if (first && key === "0") {
      first = false;
      delete values[1];
      values[2] = 30;
      values.push(4);
    }
    return v;
  });
  const expected = [["0", 1], ["1", undefined], ["2", 30], ["3", 4]];
  assert.deepEqual(source[ENTRIES](), expected);
  assert.deepEqual(source[ENTRIES](), expected);
  let nested = false;
  const trace = [];
  const reentrant = query[MAP]((v, key) => {
    trace.push(`${nested ? "inner" : "outer"}:${key}`);
    if (!nested && key === "0") { nested = true; assert.deepEqual(reentrant[ENTRIES](), expected); nested = false; }
    return v;
  });
  assert.deepEqual(reentrant[ENTRIES](), expected);
  const a = iterateEntries(query)[Symbol.iterator](), b = iterateEntries(query)[Symbol.iterator]();
  assert.deepEqual(a.next().value, ["0", 1]);
  assert.deepEqual(b.next().value, ["0", 1]);
  a.return?.();
  assert.deepEqual(b.next().value, ["1", undefined]);
  b.return?.();
  const failure = Symbol("late getter");
  const withGetter = [10, 20];
  Object.defineProperty(withGetter, "1", { get() { throw failure; } });
  assert.deepEqual(make(withGetter)[LIMIT](1)[VALUES](), [10]);
  assert.throws(() => make(withGetter)[VALUES](), error => error === failure);
  const opaque = new Proxy({}, { get() { throw failure; } });
  const payload = Symbol("opaque");
  const opaqueQuery = make([opaque, payload, undefined]);
  assert.equal(opaqueQuery[FIRST](), opaque);
  assert.deepEqual(opaqueQuery[VALUES](), [opaque, payload, undefined]);
  const publicTuples = query[ENTRIES]();
  publicTuples[0][0] = "changed";
  assert.deepEqual(query[ENTRIES](), expected);
  cases[name] = { liveKeys: expected.map(e => e[0]), reentryTrace: trace, verified: true };
}

// The prototype is an explicit indexed-array contract, not a transparent
// optimization of an arbitrary factory or a caller-overridden entries method.
const custom = [1, 2];
custom.entries = function* () { yield [0, 1]; yield [0, 2]; };
assert.throws(() => factory(custom)[VALUES](), DuplicateKeyError);
assert.deepEqual(createArraySequencePrototype(custom)[ENTRIES](), [["0", 1], ["1", 2]]);
assert.throws(() => createArraySequencePrototype({ length: 2, 0: 1 }), TypeError);
let cleaned = 0;
const external = createQuerySequence(function* () {
  try { yield ["a", 1]; yield ["b", 2]; } finally { cleaned++; }
});
assert.equal(external[FIRST](), 1);
assert.equal(cleaned, 1);
assert.equal("createArraySequencePrototype" in await import(pathToFileURL(resolve(dist, "index.js")).href), false);
console.log(JSON.stringify({ cases, externalCleanup: cleaned, customEntriesRejectedByFactory: true, prototypeIgnoresCustomEntries: true, rootExportAbsent: true }));
