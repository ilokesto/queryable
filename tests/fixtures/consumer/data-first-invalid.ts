import { createAsyncQuerySequence, createQueryable } from "@ilokesto/queryable";
import { mapQuery, whereQuery } from "@ilokesto/queryable/operators";

const record = createQueryable<string | number>({ a: "hi", b: 1 });
mapQuery(record, v => v.length);
mapQuery(record, (v: string) => v.length);
whereQuery(record, (v: string) => v.length > 0);
whereQuery(record, async v => Boolean(v));
mapQuery([1, 2], v => v);
declare const asyncSource: AsyncIterable<[string, number]>;
mapQuery(asyncSource, v => v);
const asyncQuery = createAsyncQuerySequence(async function* () { yield ["a", 1] as const; });
mapQuery(asyncQuery, v => v);
