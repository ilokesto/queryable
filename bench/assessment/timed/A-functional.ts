import assert from "node:assert/strict";
import { createQueryable } from "@ilokesto/queryable";
import { pipe, reduce } from "@ilokesto/queryable/operators";

const sum = reduce((total: number, value: number) => total + value, 0);
assert.equal(pipe(createQueryable({ a: 4, b: 1, c: 7 }), sum), 12);
assert.equal(pipe(createQueryable<number>({}), sum), 0);
