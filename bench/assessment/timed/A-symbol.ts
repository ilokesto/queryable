import assert from "node:assert/strict";
import { createQueryable, SUM } from "@ilokesto/queryable";

assert.equal(createQueryable({ a: 4, b: 1, c: 7 })[SUM](value => value), 12);
assert.equal(createQueryable<number>({})[SUM](value => value), 0);
