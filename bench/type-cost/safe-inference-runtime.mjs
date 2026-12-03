import assert from "node:assert/strict";
import { createQueryable, createQuerySequence } from "@ilokesto/queryable";
import { entries, lazy, map, pipe, values, where } from "@ilokesto/queryable/operators";
import { mapQuery, whereQuery } from "./data-first-prototype.js";

const source = createQueryable({ a: "hi", b: 1, c: "", d: undefined, ["__proto__"]: "ok" });
const filter = v => typeof v === "string";
const mapper = (v, key) => `${key}:${v.length}`;
assert.deepEqual(
  entries(mapQuery(whereQuery(source, filter), mapper)),
  entries(map(mapper)(where(filter)(source))),
);
assert.deepEqual(entries(whereQuery(source, Boolean)), entries(where(Boolean)(source)));
assert.deepEqual(entries(whereQuery(source, () => false)), []);
assert.deepEqual(entries(mapQuery(source, v => v)), entries(source));

let traversals = 0;
let calls = 0;
const sequence = createQuerySequence(function* () {
  traversals++;
  yield ["a", "hi"];
  yield ["b", 1];
});
const chain = pipe(lazy(sequence), q => whereQuery(q, filter), q => mapQuery(q, (v, k) => {
  calls++;
  return mapper(v, k);
}));
assert.equal(traversals, 0);
assert.equal(calls, 0);
assert.deepEqual(values(chain), ["a:2"]);
assert.deepEqual(values(chain), ["a:2"]);
assert.equal(traversals, 2);
assert.equal(calls, 2);
const thrown = {};
assert.throws(() => mapQuery(source, () => { throw thrown; }), e => e === thrown);
const deferred = mapQuery(lazy(source), () => { throw thrown; });
assert.throws(() => values(deferred), e => e === thrown);
let emptyCalls = 0;
assert.deepEqual(values(mapQuery(createQueryable({}), v => { emptyCalls++; return v; })), []);
assert.equal(emptyCalls, 0);
const promises = values(mapQuery(createQueryable({ a: 1 }), async v => v + 1));
assert.ok(promises[0] instanceof Promise);
assert.deepEqual(await Promise.all(promises), [2]);
console.log("data-first prototype: runtime parity passed");
