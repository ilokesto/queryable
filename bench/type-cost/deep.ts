import { createQueryable, WHERE, MAP, SORT, LAZY, LIMIT, VALUES } from "@ilokesto/queryable";
import { pipe, where, map, values, limit, lazy } from "@ilokesto/queryable/operators";

const input = createQueryable<0 | 1 | 2 | null>({ a: 1, b: null });
export const simple = input[WHERE](Boolean)[MAP](n => n + 1)[VALUES]();
export const deep = input[WHERE](Boolean)
  [MAP](n => ({ n, text: String(n) }))
  [WHERE](value => value.n > 0)
  [SORT]((a, b) => a.n - b.n)
  [LAZY]()
  [MAP](value => ({ ...value, even: value.n % 2 === 0 }))
  [LIMIT](10)
  [MAP](value => value.text)
  [WHERE](text => text.length > 0)
  [MAP](text => ({ size: text.length }))
  [LIMIT](3)
  [MAP](value => value.size);
export const functional = pipe(
  pipe(input, where(Boolean), map((n: 1 | 2) => ({ n, text: String(n) })), lazy),
  map((value: { n: 1 | 2; text: string }) => value.text), limit(3), values,
);
export const checked: number[] = deep[VALUES]();
