# @ilokesto/queryable

Contributors: follow the English API contract in [JSDOC.md](./JSDOC.md) and run `pnpm lint:jsdoc`. The full `pnpm test` gate also checks semantic documentation.

Query records with shared Symbol methods, ordered sequences, and optional lazy evaluation.

![Public npm target](https://img.shields.io/badge/status-public_npm_target-555?style=flat)

[한국어](./README.ko.md)

- **Composable queries** for filtering, sorting, mapping, and grouping.
- **Explicit ordering** with sequences that preserve comparator order.
- **Lazy when needed** with short-circuit lookups and no runtime dependencies.

## When to use Queryable

Use Queryable when original string keys matter, when you need explicit ordered
sequences, or when you want repeatable lazy queries with a consistent set of
shared Symbol operators. For ordinary array transformations or a single
filter where keys do not matter, start with native arrays or a native loop.
Remeda and Lodash are also reasonable choices for array-oriented functional
composition. Queryable is not a drop-in array-performance optimization.

## Installation

```sh
pnpm add @ilokesto/queryable
```

Use a Node version supported by the package manifest (currently >=24.22.1).
This README follows the repository's main branch; an installed published
version may not yet include additions such as `whereQuery` and `mapQuery`.

## Local setup

Run inside this repository; cross-repository workspace links are unsupported.

```sh
pnpm install --frozen-lockfile
pnpm build
```

## Quick start

Start with the Symbol DSL: the receiver supplies callback types, and this
style covers all operator families, including joins and async queries.

```ts
import { createQueryable, WHERE, SORT, LIMIT, MAP, VALUES } from "@ilokesto/queryable";

const users = createQueryable({
  alice: { name: "Alice", age: 25 },
  bob: { name: "Bob", age: 30 },
  charlie: { name: "Charlie", age: 20 },
});

const names = users
  [WHERE](user => user.age >= 25)
  [SORT]((a, b) => b.age - a.age)
  [LIMIT](2)
  [MAP](user => user.name)
  [VALUES](); // ["Bob", "Alice"]
```

`PICK` selects record keys, not fields inside values. After `SORT`, use `VALUES` or `ENTRIES` to preserve order. Lazy views rerun on each consumption; values remain shallow references.

For numeric aggregation, use a dedicated Symbol:

```ts
import { SUM } from "@ilokesto/queryable";

const totalAge = users[SUM](user => user.age); // 75
```

### Functional operators

Use `whereQuery(query, predicate)` and `mapQuery(query, mapper)` from
`@ilokesto/queryable/operators` when you want callback types inferred from
the receiver, including inside a pipeline:

```ts
import { createQueryable } from "@ilokesto/queryable";
import { mapQuery, pipe, values, whereQuery } from "@ilokesto/queryable/operators";

const mixed = createQueryable<string | number>({ a: "hello", b: 42 });
const lengths = pipe(
  mixed,
  query => whereQuery(query, value => typeof value === "string"),
  query => mapQuery(query, value => value.length),
  values,
); // number[]: [5]
```

Both operators preserve original keys and record or sequence mode. Lazy
inputs defer evaluation, and the callbacks receive `(value, originalKey)`.
`whereQuery` requires a synchronous boolean predicate and supports type
guards and `Boolean`; `mapQuery` keeps returned promises as values without
awaiting them. The existing data-last `where(predicate)` and `map(mapper)`
remain available for reusable stages; nested generic factories may require
callback annotations.

For example, build a reusable data-last stage before the receiver exists:

```ts
import { pipe, reduce, where } from "@ilokesto/queryable/operators";

const positive = where((value: number) => value > 0);
const total = pipe(
  createQueryable({ a: 2, b: -1, c: 3 }),
  positive,
  reduce((sum: number, value: number) => sum + value, 0),
); // 5
```

| Need | Recommended style |
| --- | --- |
| First query, precise receiver types, full operator coverage | Symbol DSL |
| Functional composition with inferred filter/map callbacks | `whereQuery` / `mapQuery` with `pipe` |
| Reuse a unary operation before its input exists | Data-last `where` / `map` |
| Join, traversal, advanced aggregation, or async operations | Symbol operators; use a Symbol stage inside `pipe` if needed |

`pipe` and `compose` support one to four unary stages per call. Nest pipelines
or consume with a separate terminal for longer chains. The functional adapters
are synchronous, and not every Symbol operator has an adapter. In particular
use `LEFT_JOIN`, `MAP_CONCURRENT` and async `[VALUES]()` directly for those
capabilities, rather than looking for functional equivalents.

## Evaluation, ordering, and ownership

Choose eager records for small full-result transformations and direct key
access. Choose `LAZY` before expensive transformations when a prefix or a
short-circuit terminal may avoid work. `LAZY` is not a cache:

```ts
import { LAZY, ENTRIES } from "@ilokesto/queryable";

let visits = 0;
const live = users[LAZY]()
  [WHERE](user => { visits++; return user.age >= 25; })
  [MAP](user => user.name)
  [LIMIT](1);

// visits === 0
const first = live[ENTRIES](); // [["alice", "Alice"]]
users.alice = { name: "Alicia", age: 26 };
const second = live[ENTRIES](); // [["alice", "Alicia"]]; visits === 2
```

- `createQueryable` shallow-copies own enumerable string-keyed data; later
  changes to the original input object are not copied into the query. Nested
  values remain shared references. The lazy view rereads the constructed query.
- Records use native object key ordering, including integer-like keys.
  `SORT` returns an ordered sequence. `ENTRIES` and `VALUES` retain sequence
  order; converting to an object again uses native object ordering.
- `PICK` chooses original record keys, ignores missing and repeated requests,
  and retains stored `undefined`. Sequence PICK buffers the entire upstream
  and emits unique existing keys in requested order; it cannot stop when
  the first requested key is found.
- `SORT`, finite negative `LIMIT`, and sequence `PICK` buffer their input;
  grouping materializes eagerly. A downstream positive `LIMIT` cannot undo
  those earlier costs.
- For repeatable externally keyed inputs, use `createQuerySequence` with a
  fresh iterator or repeatable iterable on each consumption. Duplicate keys
  reject by default; explicit first/last policies retain first-key order,
  and last-wins buffers input.

Use `createShapeQueryable(input, whitelist)` for shallow readonly snapshots of
selected own enumerable keys.

## Async queries and streams

Use the async constructor for asynchronous or Promise-valued sources and
consume with async Symbol terminals:

```ts
import { createAsyncQuerySequence, MAP, VALUES } from "@ilokesto/queryable";

const controller = new AbortController();
const query = createAsyncQuerySequence(async function* (signal) {
  signal?.throwIfAborted();
  yield ["a", 2] as const;
}, { signal: controller.signal });

const result = await query[MAP](async (value, _key, signal) => {
  signal?.throwIfAborted();
  return value * 2;
})[VALUES](); // [4]
```

Create a fresh cursor for each consumption. For real I/O, forward the
configured signal to source work and the callback's signal to its external
work; use iterator `finally` to release owned resources. Call
`controller.abort(reason)` to cancel; the source and callbacks must cooperate
with cancellation. Ordinary async `MAP` is sequential; use `MAP_CONCURRENT`
with explicit bounds when concurrency is needed. See
[the cancellation example](./tests/fixtures/consumer/migration-example.ts)
and [concurrency/stream examples](./tests/fixtures/consumer/family-examples.ts).

Stream adapters generate unique ordinal keys without retaining consumed-key history.
Custom `key` callbacks retain collision checking and track previously emitted keys.

## Performance guidance

Performance depends on the source, operation, conversion boundary and callback cost.
The [final cross-library comparison](./bench/comparison-final-results.md)
uses the main source at `a71130d` (manifest 0.1.3), Node 24.22.1,
Remeda 2.51.0, Lodash 4.18.1, and Apple M4 Pro on December 3, 2026.
For the prepared 10,000-record filter/map/first-five workload, callback
counts are 10/5 for Queryable lazy and 10,000/5,000 for eager.
Median time was 503.2/397.5 μs lazy and 1,886.9/1,886.9 μs eager in
two reversed passes. The native loop measured 478.5/425.3 μs with the
same callback order, and competing prepared array paths exclude record
normalization. Queryable had no fastest median in that comparison matrix.
See the linked end-to-end results before choosing an implementation.
Callback interleaving differs from eager stage-wise evaluation; these
pure-callback output comparisons are not equivalence under side effects.

More focused evidence:

- [Short fusion](./bench/fusion-short-results.md),
  [sequence PICK](./bench/pick-wide-results.md), and
  [entry collection](./bench/execution-cost-results.md) measure specific
  before/after execution mechanisms, not a universal library speedup.
- [Type costs](./bench/type-cost/RESULTS.md) distinguish compiler counters
  from elapsed check time; [receiver-first design](./bench/type-cost/SAFE-INFERENCE-DESIGN.md)
  documents the inference and compatibility experiments.
- [Packed consumer bundles](./bench/consumer-bundle-results.md): with
  esbuild 0.28.2, browser ES2023 ESM, an async-only root consumer dropped
  from 25,358 to 6,627 minified bytes. Full synchronous constructors still
  retain all shared methods (about 19 KB in that fixture). A small standalone
  adapter import excludes its provider; do not treat it as a whole application
  size. `/operators` and `/symbols` retain lightweight native ESM boundaries.

These are local batch measurements, not latency guarantees. Retained heap,
sampled allocation and peak memory are different metrics. Usage guidance
draws on the [#79 task assessment](./bench/assessment/RESULTS.md), two AI
evaluators and zero human participants, not a human usability study.

## Further reading

- [Executable guide examples](./tests/fixtures/consumer/guide-examples.ts)
- [Executable migration example](./tests/fixtures/consumer/migration-example.ts)
- [Operation examples](./tests/fixtures/consumer/family-examples.ts)
- [Benchmark methodology](./bench/README.md) and [measured results](./bench/RESULTS.md)

<details>
<summary>Development</summary>

Use Node 24 (see `.nvmrc`) and the pnpm version pinned in `package.json`.

```sh
pnpm typecheck
pnpm test
pnpm bench
```

`pnpm test` builds once and runs `test:unit`, `test:types`, and `test:tooling`. Runtime tests live in `tests/unit`, compiler checks use `tests/tsconfig.json`, and packed-consumer fixtures live in `tests/fixtures/consumer`.

Main merges maintain a Changesets release PR. Merging that PR publishes only the exact successful Verify artifact; local publishing is forbidden. Configure the shared organization `NPM_TOKEN` with access to this repository. Benchmarks are measurements, not correctness gates; Remeda is a development-only comparison dependency.

</details>

Based on Ayden's [Proxy/prototype memory experiment](https://ayden94.com/posts/memory-cost-proxy-and-prototype).
