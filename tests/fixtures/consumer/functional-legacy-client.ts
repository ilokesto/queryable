import type { format } from "./functional-legacy-provider.js";
import { map } from "@ilokesto/queryable/operators";
import type { Queryable, QuerySequence } from "@ilokesto/queryable";

export const myFormat: typeof format = q => map((n: number) => String(n))(q);

type LegacyStage<T, U> = <Q extends QuerySequence<T>>(query: Q) =>
  Q extends Queryable<unknown> ? Queryable<U> : QuerySequence<U>;

export function stageCompatibility<T, U>(
  mapper: (value: T, key: string) => U,
  previous: LegacyStage<T, U>,
): LegacyStage<T, U> {
  const current = map(mapper);
  const fromOld: typeof current = previous;
  const toOld: LegacyStage<T, U> = current;
  void fromOld;
  return toOld;
}

export function asSequence<T>(record: Queryable<T>): QuerySequence<T> {
  return record;
}
