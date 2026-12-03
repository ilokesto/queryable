import { VALUES, createQueryable } from "@ilokesto/queryable";
import type { Queryable, QuerySequence } from "@ilokesto/queryable";
import { limit, map, pick, pipe, where } from "@ilokesto/queryable/operators";

// Compile-only fixture: these declarations model structural consumer receivers.
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2) ? true : false;
declare function equal<T extends true>(): void;

// Structural receivers are supported, including refinements of a terminal.
interface Specialized extends QuerySequence<number> {
  [VALUES](): 1[];
}
declare const specialized: Specialized;
export const limited = limit(1)(specialized);
export const picked = pick("a")(specialized);

declare const indexed: QuerySequence<number> & Record<string, unknown>;
export const mappedIndexed = map((n: number) => String(n))(indexed);
declare const either: Queryable<1 | 0> | QuerySequence<1 | 0>;
export const narrowedEither = pipe(either, where(Boolean));

const record = createQueryable<1 | 0>({ a: 1 });
const narrowed = where(Boolean)(record);
equal<Equal<typeof narrowed, Queryable<1>>>();
equal<Equal<typeof mappedIndexed, QuerySequence<string>>>();
equal<Equal<typeof limited, QuerySequence<number>>>();
equal<Equal<typeof picked, QuerySequence<number>>>();
equal<Equal<typeof narrowedEither, Queryable<1> | QuerySequence<1>>>();
