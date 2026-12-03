import assert from "node:assert/strict";
import { createQueryable, WHERE, MAP, ENTRIES } from "@ilokesto/queryable";

const result = createQueryable<string | number>({ a: "cat", b: 2, c: "owl", d: "" })
    [WHERE](value => typeof value === "string")
    [MAP](value => value.length)
    [ENTRIES]();
const exact: [string, number][] = result;
assert.deepEqual(exact, [["a", 3], ["c", 3], ["d", 0]]);
