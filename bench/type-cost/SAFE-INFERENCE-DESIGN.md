# Safe contextual inference: opt-in data-first operators

Status: historical design and executable prototype. The approved implementation
adds `whereQuery` and `mapQuery` to the root and `/operators` exports;
the packed regression fixtures are under `tests/fixtures/consumer/data-first*`.
Baseline: main `b93acef0440a2f72b24f379208736324988b31e9`, following PR #99.

## Problem and recommendation

The existing data-last API needs callback annotations in some nested
expressions because the compiler must instantiate the factory before
it has the receiver's value type. `pipe` supplies contextual input to its
unary stages, but not reliably to the callback inside a generic factory.

```ts
// Current: v in map is unknown.
pipe(record, where(v => typeof v === "string"), map(v => v.length), values);
```

Do not replace `Transform<T,U>` with concrete overloads or simplify
the `Mapped` conditional. Twelve earlier experiments and a real previously
emitted generic consumer demonstrated why this is unsafe: some make the
example compile but lose record mode or distributive union precision,
and others introduce generic TS2322 errors. See [RESULTS.md](./RESULTS.md).

Recommend an **additive, receiver-first** alternative. Names below are
provisional. A future release could select distinct exports or a dedicated
subpath after a naming and package-surface review.

```ts
const record = createQueryable<string | number>({ a: "hi", b: 1 });

const result = pipe(
  record,
  q => whereQuery(q, v => typeof v === "string"),
  q => mapQuery(q, v => v.length),
  values,
); // number[]

const strings = whereQuery(record, v => typeof v === "string");
// Queryable<string>
```

The alternative costs one explicit receiver at each callback-bearing
stage, rather than an annotation. It also works as a standalone function.
For callers preferring the shortest syntax with strong inference, the
existing Symbol API remains available without any addition:

```ts
record[WHERE](v => typeof v === "string")[MAP](v => v.length)[VALUES]();
```

Keep `pipe`, `compose`, `where(predicate)` and `map(callback)` unchanged.
Existing reusable data-last stages remain the appropriate tool when
the receiver is not available at the stage's definition. No wrapper or
stateful query builder is needed for the proposed alternative.

## Type and runtime contract

The prototype in [`data-first-prototype.ts`](./data-first-prototype.ts)
uses exactly the existing full-structure `Value` and distributive
`Mapped` definitions. The receiver `Q` is inferred before the callback
is contextually typed, and return mode is determined from `Q`, not its
generic constraint. Mapping and filtering delegate directly to the
existing Symbol methods with no assertion, `any`, custom iterator,
materialization, or dependency. The filter overload order preserves
Boolean, always-false, type-guard and ordinary predicate behavior.

```ts
type Value<Q> = Q extends QuerySequence<infer T> ? T : never;
type Mapped<Q, U> =
  Q extends Queryable<unknown> ? Queryable<U> : QuerySequence<U>;

declare function mapQuery<Q extends QuerySequence<unknown>, U>(
  query: Q,
  fn: (value: Value<Q>, key: string) => U,
): Mapped<Q, U>;
```

The implementation overload uses `QuerySequence<T>` and directly calls
`query[MAP](fn)`. `whereQuery` uses equivalent overloads and `query[WHERE]`.
Keys, callback order, thrown-value identity, empty behavior, lazy
repeatability and opaque mapper values are inherited from these methods.
An async predicate does not satisfy the synchronous boolean contract.
A Promise returned by a mapper is an opaque value, not awaited; this
intentionally matches existing synchronous MAP semantics.

## Verified design evidence

Against the exact packed PR #99 candidate, Node 24.22.1 and TypeScript
6.0.3 with strict NodeNext, `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `verbatimModuleSyntax`, and full library
checking:

| Probe | Observed result |
| --- | --- |
| Annotation-free two-stage `pipe` then `values` | `number[]` |
| Record / sequence type guard | `Queryable<string>` / `QuerySequence<number>` |
| Direct and piped record/sequence union | Both mode arms retained |
| Heterogeneous value union | Both mode arms retained |
| Boolean / always-false predicates | `Queryable<1>` / `Queryable<never>` |
| Discriminated shape | `Queryable<{ kind: "cat" }>` |
| Refined terminal return type | Full query value `number`, not terminal literal `1` |
| String-indexed structural sequence | Sequence, not record |
| Generic receiver `Q extends QuerySequence<number>` | Callback supports `toFixed()` and legacy conditional return assignable |
| Existing annotated pipeline and previous generic provider/client | Compile successfully unchanged |
| Promise-valued mapper | `Queryable<Promise<string>>` |

All positive equality assertions and declaration emission passed.
The six negative cases failed at their intended expressions:
TS2339 (un-narrowed union member), TS2345 (overly narrow mapper),
TS2769 (overly narrow predicate and async predicate), TS2345 (array
and async iterable receivers). No errors were suppressed.

The runnable prototype was also tested against shared runtime methods:
record mapping/filtering and Boolean selection match the existing
data-last API, including a special `__proto__` key and stored undefined.
False and empty results, original callback keys, lazy zero work before
consumption, two independent repeat consumptions, eager and lazy thrown
object identity, and opaque Promise values all passed.

## Reproduction

Use the pinned toolchain. From repository root, build and obtain a fresh
packed standalone consumer from the existing cost harness.

```sh
pnpm build
node bench/type-cost/run.mjs dist /tmp/queryable-safe-inference-baseline
```

The harness prints the temporary packed consumer directory. In the next
commands replace `PACKED` with that directory's `consumer` subdirectory;
run from the repository root.

```sh
ROOT="$PWD"
PACKED=/path/to/printed/temporary/directory/consumer
cp bench/type-cost/data-first-prototype.ts \
   bench/type-cost/safe-inference-{trial,invalid}.ts \
   bench/type-cost/safe-inference-runtime.mjs "$PACKED/"
cd "$PACKED"
tsc() {
  node "$ROOT/node_modules/typescript/lib/tsc.js" \
    --target es2022 --module nodenext --moduleResolution nodenext \
    --strict --noUncheckedIndexedAccess --exactOptionalPropertyTypes \
    --verbatimModuleSyntax --types ./empty "$@"
}
tsc --declaration data-first-prototype.ts safe-inference-trial.ts functional-legacy-client.ts
node safe-inference-runtime.mjs
tsc --noEmit safe-inference-invalid.ts  # expected exit 2, six diagnostics
```

## Release gate if adopted

- Choose final names and export location; avoid overload changes to
  existing operators and avoid unnecessary API duplication.
- Extend receiver-first signatures only to callbacks where inference
  materially benefits (e.g. SORT/FIND/SOME/REDUCE); each has distinct
  mode, narrowing or accumulator contracts and needs independent tests.
- Promote prototype assertions to packed tests, adding emitted
  downstream clients, actual async-query receiver rejection, exact
  callback/key and shape contracts, and applicable supported TS versions.
- Compare compiler cost and completions against the merged #78 baseline
  without imposing timing thresholds. This design experiment establishes
  correctness on the tested workload, not a cost improvement claim.
- Run full `pnpm check`, retain all existing tests and prior emitted
  generic declarations, document the additive API in both READMEs
  and JSDoc, and add an appropriate Changeset after implementation approval.

No code under `src/`, package exports, version, or release behavior is
modified by this design. The existing functional API is still supported.
