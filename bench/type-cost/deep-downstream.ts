import type { Queryable, QuerySequence } from "@ilokesto/queryable";
import { deep, simple, functional } from "./dist/deep.js";
import { limited, picked, mappedIndexed, narrowedEither } from "./contract-output/functional-contracts.js";

export const sequence: QuerySequence<number> = deep;
export const numbers: number[] = simple;
export const strings: string[] = functional;
export const limitedSequence: QuerySequence<number> = limited;
export const pickedSequence: QuerySequence<number> = picked;
export const indexedSequence: QuerySequence<string> = mappedIndexed;
export const truthy: QuerySequence<1> | Queryable<1> = narrowedEither;
