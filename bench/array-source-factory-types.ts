// Equivalent explicit ordinal wrapper using the existing public factory.
import { createQuerySequence, MAP, WHERE, VALUES } from "../dist/index.js";
import type { QuerySequence } from "../dist/index.js";

function createArraySequence<T>(values: readonly T[]): QuerySequence<T | undefined> {
  return createQuerySequence<T | undefined>(function* () {
    for (const [index, value] of values.entries()) {
      yield [String(index), value];
    }
  });
}
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
declare function equal<T extends true>(): void;

const dense = createArraySequence([1, 2, 3]);
equal<Equal<typeof dense, QuerySequence<number | undefined>>>();
const tuple = createArraySequence(["a", 1] as const);
equal<Equal<typeof tuple, QuerySequence<"a" | 1 | undefined>>>();
const values = dense[WHERE]((v): v is number => v !== undefined)[MAP](v => v * 2)[VALUES]();
equal<Equal<typeof values, number[]>>();
const keys = tuple[MAP]((value, key) => `${key}:${String(value)}`)[VALUES]();
equal<Equal<typeof keys, string[]>>();
