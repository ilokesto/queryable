import {
  createQueryable, createAsyncQuerySequence, WHERE, SORT, LIMIT, MAP, VALUES, LAZY, ENTRIES, SUM,
} from "@ilokesto/queryable";
import { mapQuery, pipe, reduce, values, where, whereQuery } from "@ilokesto/queryable/operators";

const users = createQueryable({
  alice: { name: "Alice", age: 25 },
  bob: { name: "Bob", age: 30 },
  charlie: { name: "Charlie", age: 20 },
});
export const names = users
  [WHERE](user => user.age >= 25)
  [SORT]((a, b) => b.age - a.age)
  [LIMIT](2)
  [MAP](user => user.name)
  [VALUES]();
export const totalAge = users[SUM](user => user.age);

const mixed = createQueryable<string | number>({ a: "hello", b: 42 });
export const lengths: number[] = pipe(
  mixed,
  query => whereQuery(query, value => typeof value === "string"),
  query => mapQuery(query, value => value.length),
  values,
);

const positive = where((value: number) => value > 0);
export const total = pipe(
  createQueryable({ a: 2, b: -1, c: 3 }),
  positive,
  reduce((sum: number, value: number) => sum + value, 0),
);

let visits = 0;
const live = users[LAZY]()
  [WHERE](user => { visits++; return user.age >= 25; })
  [MAP](user => user.name)
  [LIMIT](1);
export const beforeConsumption = visits;
export const first = live[ENTRIES]();
users.alice = { name: "Alicia", age: 26 };
export const second = live[ENTRIES]();
export const afterConsumption = visits;

export async function asyncGuide() {
  const controller = new AbortController();
  const query = createAsyncQuerySequence(async function* (signal) {
    signal?.throwIfAborted();
    yield ["a", 2] as const;
  }, { signal: controller.signal });
  const result = await query[MAP](async (value, _key, signal) => {
    signal?.throwIfAborted();
    return value * 2;
  })[VALUES]();
  return result;
}
