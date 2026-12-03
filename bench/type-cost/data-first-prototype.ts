// Experimental only; not part of any package export.
import { MAP, WHERE } from "@ilokesto/queryable";
import type { Queryable, QuerySequence, Truthy } from "@ilokesto/queryable";

type Value<Q> = Q extends QuerySequence<infer T> ? T : never;
type Mapped<Q, U> = Q extends Queryable<unknown> ? Queryable<U> : QuerySequence<U>;

export function mapQuery<Q extends QuerySequence<unknown>, U>(
  query: Q, fn: (value: Value<Q>, key: string) => U,
): Mapped<Q, U>;
export function mapQuery<T, U>(query: QuerySequence<T>, fn: (value: T, key: string) => U): QuerySequence<U> {
  return query[MAP](fn);
}

export function whereQuery<Q extends QuerySequence<unknown>>(query: Q, predicate: BooleanConstructor): Mapped<Q, Truthy<Value<Q>>>;
export function whereQuery<Q extends QuerySequence<unknown>>(query: Q, predicate: (value: Value<Q>, key: string) => false): Mapped<Q, never>;
export function whereQuery<Q extends QuerySequence<unknown>, S extends Value<Q>>(query: Q, predicate: (value: Value<Q>, key: string) => value is S): Mapped<Q, S>;
export function whereQuery<Q extends QuerySequence<unknown>>(query: Q, predicate: (value: Value<Q>, key: string) => boolean): Mapped<Q, Value<Q>>;
export function whereQuery<T>(query: QuerySequence<T>, predicate: (value: T, key: string) => boolean): QuerySequence<T> {
  return query[WHERE](predicate);
}
