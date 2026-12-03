// Compile-only design experiment against the packed public package.
import { createQueryable, createQuerySequence, VALUES } from "@ilokesto/queryable";
import type { Queryable, QuerySequence } from "@ilokesto/queryable";
import { map, where, pipe, values, lazy } from "@ilokesto/queryable/operators";
import { mapQuery, whereQuery } from "./data-first-prototype.js";

type Mapped<Q, U> = Q extends Queryable<unknown> ? Queryable<U> : QuerySequence<U>;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2) ? true : false;
declare function equal<T extends true>(): void;

const record = createQueryable<string | number>({ a: "hi", b: 1 });
const narrowed = whereQuery(record, v => typeof v === "string");
const result = pipe(record, q => whereQuery(q, v => typeof v === "string"), q => mapQuery(q, v => v.length), values);
equal<Equal<typeof narrowed, Queryable<string>>>();
equal<Equal<typeof result, number[]>>();
const seq = lazy(record);
const narrowedSeq = whereQuery(seq, v => typeof v === "number");
equal<Equal<typeof narrowedSeq, QuerySequence<number>>>();
declare const either: Queryable<string | number> | QuerySequence<string | number>;
const narrowedEither = whereQuery(either, v => typeof v === "string");
equal<Equal<typeof narrowedEither, Queryable<string> | QuerySequence<string>>>();
const pipedEither = pipe(either, q => whereQuery(q, v => typeof v === "string"), q => mapQuery(q, v => v.length));
equal<Equal<typeof pipedEither, Queryable<number> | QuerySequence<number>>>();
const truthy = whereQuery(createQueryable<0 | 1 | undefined>({ a: 1 }), Boolean);
equal<Equal<typeof truthy, Queryable<1>>>();
const empty = whereQuery(record, () => false);
equal<Equal<typeof empty, Queryable<never>>>();
interface Specialized extends QuerySequence<number> {
  [VALUES](): 1[];
}
declare const specialized: Specialized;
const mappedSpecialized = mapQuery(specialized, value => value);
equal<Equal<typeof mappedSpecialized, QuerySequence<number>>>();
declare const indexed: QuerySequence<number> & Record<string, unknown>;
const mappedIndexed = mapQuery(indexed, value => String(value));
equal<Equal<typeof mappedIndexed, QuerySequence<string>>>();
const shaped = createQueryable({ a: { kind: "cat" as const }, b: { kind: "dog" as const } });
const selected = whereQuery(shaped, v => v.kind === "cat");
equal<Equal<typeof selected, Queryable<{ kind: "cat" }>>>();

// Control: existing API and emitted generic clients remain exactly as before.
const legacy = pipe(record, where((v: string | number): v is string => typeof v === "string"), map((v: string) => v.length), values);
equal<Equal<typeof legacy, number[]>>();
const seq2 = createQuerySequence(() => [["a", 1]]);
const mappedSeq2 = mapQuery(seq2, (v, k) => `${k}:${v}`);
equal<Equal<typeof mappedSeq2, QuerySequence<string>>>();
declare const mixed: Queryable<number> | QuerySequence<string>;
const mixedMapped = mapQuery(mixed, v => String(v));
equal<Equal<typeof mixedMapped, Queryable<string> | QuerySequence<string>>>();
const promised = mapQuery(record, async v => String(v));
equal<Equal<typeof promised, Queryable<Promise<string>>>>();

export function genericMapped<Q extends QuerySequence<number>>(q: Q): Mapped<Q, string> {
  return mapQuery(q, value => value.toFixed());
}
