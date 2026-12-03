# Packed consumer type-cost baseline (#78)

Base revision `4e83ce15b33d18c670014bf82ee48c831936b7d0`, package 0.1.3,
Node 24.22.1, pnpm 12.25.1, TypeScript 6.0.3, Apple M4 Pro (Darwin arm64).
The input was the independently compiled, unchanged baseline dist at
`/tmp/queryable-fusion74.8KSU4j/baseline`. SHA-256 of sorted declaration
filenames concatenated with their bytes:
`7512731570b1ab652b410aae614f65493bdfcbb11c5d4059cdb3be5d5d3041c3`.

## Reproduce

```sh
# Use the pinned versions, install dependencies with the frozen lockfile.
# Supply an independently built dist for the desired revision.
node bench/type-cost/run.mjs /path/to/baseline/dist /tmp/queryable-type-cost-baseline
```

The harness makes a fresh npm tarball from the supplied dist and current
manifest and extracts it into a standalone ESM consumer. It reuses the existing
consumer, streams, functional, modules, shape, migration and family examples
(including guard/Boolean narrowing, join and async); `deep.ts` adds a short
and a 12-stage Symbol chain and nested functional pipeline. The compiler is
invoked in five fresh serial processes using the same strict NodeNext flags,
without `skipLibCheck`, incremental mode, or emission. These include default
library checking, so results are whole-consumer figures, not marginal
Queryable-only times. Declaration emit, downstream check, diagnostic checks,
CPU profile, trace and autocomplete run separately. No correctness timing
threshold is added. The output directory contains raw logs and CPU/trace files;
the temporary consumer is retained for inspection.

The measurements below are the initial eight-root `main` workload.
After independent review uncovered a previously emitted generic declaration
compatibility case, the harness was extended with a separate `legacy`
workload, without changing the eight measured roots. See `RESULTS.md` for
the final paired measurements and the rejected initial candidate.

## Measurements

| Run | Check (s) | Total (s) | Instantiations | Types | Memory (K) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.63 | 0.76 | 242965 | 86030 | 220829 |
| 2 | 0.64 | 0.76 | 242965 | 86030 | 225938 |
| 3 | 0.65 | 0.77 | 242965 | 86030 | 224154 |
| 4 | 0.61 | 0.73 | 242965 | 86030 | 224787 |
| 5 | 0.73 | 0.95 | 242965 | 86030 | 223063 |
| Median | 0.64 | 0.76 | 242965 | 86030 | 224154 |

Output: 96 files, 56,131 library lines, 2,881 definition lines, 521 source
lines, 176,700 symbols, 26,525 assignability cache entries. ExtendedDiagnostics
memory is the compiler's reported memory, not process peak RSS. At this
duration timing noise is substantial; exact instantiations are particularly
useful for candidate comparisons.

## Compiler evidence

CPU profile sample self-times (milliseconds, one separate run):

| Compiler function | Self time (ms) |
| --- | ---: |
| recursiveTypeRelatedTo | 25.2 |
| getObjectTypeInstantiation | 19.8 |
| isRelatedTo | 18.2 |
| getReducedApparentType | 16.9 |
| instantiateTypeWorker | 14.1 |
| propertiesRelatedTo | 10.8 |
| structuredTypeRelatedToWorker | 10.7 |

The trace associates the deep functional pipeline declaration with a 56 ms
check event. Several nested (not additive) 20–27 ms
`structuredTypeRelatedTo` events compare `Queryable` instances and
`Operations`, recursively reaching the `BFS` method's explicit `this`
parameter. For example source/target trace type IDs 58531/48183 and
58558/51326 correspond to a `Queryable` with the falsy union and
`Operations<unknown, "record">`, then the corresponding BFS method
comparison; IDs 78396/48183 and 78542/51326 show an analogous comparison
for the deep fixture's `0 | 1 | 2 | null` input. Declaration locations:
`dist/index.d.ts` lines 346–722 (Operations), 347–363 (BFS),
722–733 (Queryable). This is evidence of expensive structural
assignability through the large public interface, not an isolated BFS
runtime bottleneck.

The candidate to investigate is `src/functional.ts`:
`Mapped<Q,U> = Q extends Queryable<unknown> ? ...` and
`Value<Q> = Q extends QuerySequence<infer T> ? ...`, plus the generic
`Transform`/stage constraints. They repeatedly encounter recursively
typed interfaces, including all their methods, for a simple mode/value
question. Prefer narrowly changing this classification if it can preserve
structural assignability, record/sequence distinction, precise value and
Boolean inference and declaration behavior. The trace does not justify a
broad rewrite or simply changing the meaning of Queryable's `this` types.

## Contract observations

- All eight positive producer roots checked and declaration emit succeeded;
  the existing downstream fixture checked with no errors. The deep
  declarations retain `number[]`, `QuerySequence<number>`, `string[]`,
  `number[]`, respectively.
- `invalid.ts`: TS2684 twice (unbound `this`), TS2345 twice (invalid
  source/parameter), TS2769 (predicate overload rejected), TS2322 twice
  (wrong assignment), TS2339 (record key on sequence) and TS2540 (readonly
  property). Separate modular invalid file preserves six export/import
  rejections.
- The #79 assessment invalid fixture yields TS2305 for unsupported
  `leftJoin`, `mapConcurrent`, `sum` functional imports; TS18046 on
  annotation-free `animal.length` after the data-last guard; and TS2345
  for the async source passed to the sync terminal.
- Queryable Symbol `WHERE` followed by `MAP` offers string completion members
  (49 in this compiler/standard-library combination, including `length`,
  `substring`, `toUpperCase`); analogous annotation-free
  functional stages offer none. This language-service probe records actual
  completion names, not an estimate from program output.

Raw outputs are reproducible by the command above. The observed raw baseline
files are also retained at `/tmp/queryable-type-cost-baseline/` on the
measurement host. Compiler trace IDs are process-specific.
