import assert from "node:assert/strict";
import { createQueryable } from "@ilokesto/queryable";
import { pipe, where, map, entries } from "@ilokesto/queryable/operators";

const result = pipe(
    createQueryable<string | number>({ a: "cat", b: 2, c: "owl", d: "" }),
    where((value: string | number) => typeof value === "string"),
    map((value: string) => value.length),
    entries,
);
const exact: [string, number][] = result;
assert.deepEqual(exact, [["a", 3], ["c", 3], ["d", 0]]);
