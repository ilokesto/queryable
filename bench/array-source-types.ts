// Compile only against the isolated prototype build; not a shipped export.
import { createArraySequencePrototype } from "../dist/sync.js";
import type { QuerySequence } from "../dist/index.js";
import { MAP, WHERE, VALUES } from "../dist/index.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
declare function equal<T extends true>(): void;

const dense = createArraySequencePrototype([1, 2, 3]);
equal<Equal<typeof dense, QuerySequence<number | undefined>>>();
const tuple = createArraySequencePrototype(["a", 1] as const);
equal<Equal<typeof tuple, QuerySequence<"a" | 1 | undefined>>>();
const values = dense[WHERE]((v): v is number => v !== undefined)[MAP](v => v * 2)[VALUES]();
equal<Equal<typeof values, number[]>>();
const keys = tuple[MAP]((value, key) => `${key}:${String(value)}`)[VALUES]();
equal<Equal<typeof keys, string[]>>();
