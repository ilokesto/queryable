// Intentional failing consumer attempts; compile separately from tasks.ts.
import { createAsyncQuerySequence, createQueryable } from "@ilokesto/queryable";
import { leftJoin, mapConcurrent, sum, map, pipe, values, where } from "@ilokesto/queryable/operators";

const animals = createQueryable<string | number>({ a: "cat", b: 2 });
pipe(animals, where(animal => typeof animal === "string"), map(animal => animal.length), values);
const asyncSource = createAsyncQuerySequence<number>(() => [["a", 1]]);
values(asyncSource);
void [leftJoin, mapConcurrent, sum];
