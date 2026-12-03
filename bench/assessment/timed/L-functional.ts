import assert from "node:assert/strict";
import { createQueryable } from "@ilokesto/queryable";
import { pipe, lazy, where, map, limit, entries } from "@ilokesto/queryable/operators";

const predicate: string[] = [];
const mapper: string[] = [];
const view = pipe(
    createQueryable({ a: 1, b: 2, c: 3, d: 4, e: 5 }),
    lazy,
    where((value: number, key) => {
        predicate.push(key);
        return value % 2 === 0;
    }),
    map((value: number, key) => {
        mapper.push(key);
        return value * 10;
    }),
    limit(1),
);
assert.deepEqual([predicate, mapper], [[], []]);
assert.deepEqual(entries(view), [["b", 20]]);
assert.deepEqual([predicate, mapper], [["a", "b"], ["b"]]);
assert.deepEqual(entries(view), [["b", 20]]);
assert.deepEqual([predicate, mapper], [["a", "b", "a", "b"], ["b", "b"]]);
