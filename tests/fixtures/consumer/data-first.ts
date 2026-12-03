import { createQueryable, createQuerySequence, VALUES } from "@ilokesto/queryable";
import type { Queryable, QuerySequence } from "@ilokesto/queryable";
import { lazy, map, mapQuery, pipe, values, where, whereQuery } from "@ilokesto/queryable/operators";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2) ? true : false;
declare function equal<T extends true>(): void;
type Mapped<Q, U> = Q extends Queryable<unknown> ? Queryable<U> : QuerySequence<U>;

const record = createQueryable<string | number>({ a: "hi", b: 1 });
export const narrowed = whereQuery(record, v => typeof v === "string");
export const result = pipe(record, q => whereQuery(q, v => typeof v === "string"), q => mapQuery(q, v => v.length), values);
equal<Equal<typeof narrowed, Queryable<string>>>();
equal<Equal<typeof result, number[]>>();
export const narrowedSequence = whereQuery(lazy(record), v => typeof v === "number");
equal<Equal<typeof narrowedSequence, QuerySequence<number>>>();
declare const either: Queryable<string | number> | QuerySequence<string | number>;
export const narrowedEither = whereQuery(either, v => typeof v === "string");
equal<Equal<typeof narrowedEither, Queryable<string> | QuerySequence<string>>>();
export const pipedEither = pipe(either, q => whereQuery(q, v => typeof v === "string"), q => mapQuery(q, v => v.length));
equal<Equal<typeof pipedEither, Queryable<number> | QuerySequence<number>>>();
export const truthy = whereQuery(createQueryable<0 | 1 | undefined>({ a: 1 }), Boolean);
equal<Equal<typeof truthy, Queryable<1>>>();
export const empty = whereQuery(record, () => false);
equal<Equal<typeof empty, Queryable<never>>>();
interface Specialized extends QuerySequence<number> {
  [VALUES](): 1[];
}
declare const specialized: Specialized;
export const mappedSpecialized = mapQuery(specialized, value => value);
equal<Equal<typeof mappedSpecialized, QuerySequence<number>>>();
declare const indexed: QuerySequence<number> & Record<string, unknown>;
export const mappedIndexed = mapQuery(indexed, value => String(value));
equal<Equal<typeof mappedIndexed, QuerySequence<string>>>();
const shaped = createQueryable({ a: { kind: "cat" as const }, b: { kind: "dog" as const } });
export const selected = whereQuery(shaped, v => v.kind === "cat");
equal<Equal<typeof selected, Queryable<{ kind: "cat" }>>>();
const legacy = pipe(record, where((v: string | number): v is string => typeof v === "string"), map((v: string) => v.length), values);
equal<Equal<typeof legacy, number[]>>();
const seq = createQuerySequence(() => [["a", 1]]);
export const mappedSequence = mapQuery(seq, (v, k) => `${k}:${v}`);
equal<Equal<typeof mappedSequence, QuerySequence<string>>>();
declare const mixed: Queryable<number> | QuerySequence<string>;
export const mixedMapped = mapQuery(mixed, v => String(v));
equal<Equal<typeof mixedMapped, Queryable<string> | QuerySequence<string>>>();
export const promised = mapQuery(record, async v => String(v));
equal<Equal<typeof promised, Queryable<Promise<string>>>>();

export function genericMapped<Q extends QuerySequence<number>>(q: Q): Mapped<Q, string> {
  return mapQuery(q, value => value.toFixed());
}
