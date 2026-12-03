import assert from "node:assert/strict";
import { createQueryable, LEFT_JOIN, ENTRIES } from "@ilokesto/queryable";

const result = createQueryable({ a: 1, b: 9 })[LEFT_JOIN](
    createQueryable({ x: 1, y: 1, z: 3 }),
    value => value,
    value => value,
    (_value, match, key) => match.matched ? [`${key}/${match.key}`, match.value] : [`${key}/none`, null],
)[ENTRIES]();
assert.deepEqual(result, [["a/x", 1], ["a/y", 1], ["b/none", null]]);
assert.equal(new Set(result.map(([key]) => key)).size, result.length);
