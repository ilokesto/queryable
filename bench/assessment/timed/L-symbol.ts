import assert from "node:assert/strict";
import { createQueryable, LAZY, WHERE, MAP, LIMIT, ENTRIES } from "@ilokesto/queryable";

const predicate: string[] = [];
const mapper: string[] = [];
const view = createQueryable({ a: 1, b: 2, c: 3, d: 4, e: 5 })
    [LAZY]()
    [WHERE]((value, key) => {
        predicate.push(key);
        return value % 2 === 0;
    })
    [MAP]((value, key) => {
        mapper.push(key);
        return value * 10;
    })
    [LIMIT](1);
assert.deepEqual([predicate, mapper], [[], []]);
assert.deepEqual(view[ENTRIES](), [["b", 20]]);
assert.deepEqual([predicate, mapper], [["a", "b"], ["b"]]);
assert.deepEqual(view[ENTRIES](), [["b", 20]]);
assert.deepEqual([predicate, mapper], [["a", "b", "a", "b"], ["b", "b"]]);
