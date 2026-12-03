import assert from "node:assert/strict";
import { createQueryable, LEFT_JOIN } from "@ilokesto/queryable";
import { pipe, entries } from "@ilokesto/queryable/operators";

const inner = createQueryable({ x: 1, y: 1, z: 3 });
const result = pipe(
    createQueryable({ a: 1, b: 9 }),
    outer => outer[LEFT_JOIN](inner, value => value, value => value,
        (_value, match, key) => match.matched ? [`${key}/${match.key}`, match.value] : [`${key}/none`, null]),
    entries,
);
assert.deepEqual(result, [["a/x", 1], ["a/y", 1], ["b/none", null]]);
assert.equal(new Set(result.map(([key]) => key)).size, result.length);
