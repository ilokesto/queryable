# Results — issue #79

**Method:** initial shared AI-assisted heuristic assessment, supplemented by
[separately timed attempts](./timed/RESULTS.md) from a second AI evaluator;
not a human usability study.
**Version:** local `@ilokesto/queryable` 0.1.3 API at starting commit
`ca333d5222e1672ab1e78b5c11b5595f05f24252`. December 3, 2026; TypeScript
6.0.3, pnpm 12.25.1. An initial run used Node 24.21.0; the build, strict
consumer assessment, runtime assertions and all five diagnostic probes were
then reproduced on the manifest's supported Node 24.22.1.

The [task protocol](./README.md) precedes the answer implementation.
[tasks.ts](./tasks.ts) against freshly emitted public declarations compiled
without errors; running the same file yielded the observations below.
[diagnostics.ts](./diagnostics.ts) captures deliberately failing alternatives.

## Results and observed effort

The Symbol arm used root imports throughout. The functional arm used the
same root constructors and `/operators` for functions (which also have root
re-exports). Shared setup, data, expected results and external asynchronous
work are identical; no result was graded by matching a different arm.

| Task | Symbol answer | Functional answer | Observed result |
| --- | --- | --- | --- |
| F — Filter | `WHERE`, `MAP`, `ENTRIES` | `pipe`, `where`, `map`, `entries` | Both returned `[["a",3],["c",3],["d",0]]`. Symbol callbacks inferred parameter types; the functional answer used explicit callback types. |
| A — Aggregate | `SUM` | `pipe`, `reduce` | Both returned 12 on populated input and 0 on empty input. Functional equivalent needs a reducer and initial value, not a dedicated `sum`. |
| J — Join | `LEFT_JOIN`, `ENTRIES` | `pipe`, `entries` plus `LEFT_JOIN` explicitly | Both returned `[["a/x",1],["a/y",1],["b/none",null]]`. The hybrid requires the same key projection and discriminant as Symbol; no functional join adapter. |
| L — Lazy prefix | `LAZY`, `WHERE`, `MAP`, `LIMIT`, `ENTRIES` | `pipe`, `lazy`, `where`, `map`, `limit`, `entries` | Both had zero calls before terminal, visited `a,b` in the predicate and `b` in the mapper per consumption, returned `[["b",20]]` twice, and repeated the work. The functional arm consumed via a separate terminal call after the four-stage pipe. |
| C — Async | `createAsyncQuerySequence`, `MAP_CONCURRENT`, `VALUES` | `pipe` plus the same Symbol operations | Both completed in input order `[10,20,30]` with peak 2 active callbacks and source close count 1. On abort, both preserved exact reason identity, started/aborted `a,b` only, had zero active callbacks, and closed source once. No native functional async map or terminal adapter. |

All five Symbol solutions satisfied their oracles directly. The functional
surface satisfied two directly (F, L), one through its general reducer (A), and
two only through hybrid stages (J, C). These counts concern only the chosen
tasks; they are not product-wide coverage percentages, preference scores or
speed rankings.

## Discovery, compiler and cleanup observations

| Task | Lookups used | Friction and correction |
| --- | --- | --- |
| F | Quick start and `functional.ts` consumer fixture; `src/functional.ts` signatures | Symbol syntax demonstrated in README. The fixture showed annotations for data-last callbacks. A natural annotation-free attempt produced TS18046, `'animal' is of type 'unknown'`, on the mapper's property access; annotations on both stages resolved it. |
| A | `family-examples.ts` demonstrates `STATS`; `src/aggregation.ts`, `src/index.ts`, `src/functional.ts` | Dedicated `SUM` is discoverable by source/export inspection; direct functional `sum` import fails TS2305. The existing reducer solves the task, so this is convenience parity, not inability to aggregate. |
| J | `family-examples.ts` and `src/joins.ts` | Fixture demonstrates `LEFT_JOIN`, including a discriminated `match`. Need to supply a unique output tuple key and preserve unmatched outer rows; direct `leftJoin` import fails TS2305. Hybrid stage is the working escape hatch. |
| L | README lazy limitations, `migration-example.ts`, `src/functional.ts` `pipe` declarations | There are four functional pipe stages before materialization. A separate `entries(query)` allows inspection before terminal and avoids the four-stage ceiling. The Symbol expression has no corresponding stage-count constraint. |
| C | README async lifetime note, `migration-example.ts` cancellation, `family-examples.ts` concurrency, `src/async.ts` and `src/concurrency.ts` | `mapConcurrent` import fails TS2305; `values(asyncSource)` fails TS2345 because `AsyncQuerySequence<number>` is not a `QuerySequence<unknown>` (diagnostic lists 62 missing synchronous operators). The working hybrid explicitly dispatches both Symbols. Both use a fresh source, attach the abort listener before announcing readiness, and forward the mapper's child signal to external work. |

The diagnostic probe exited 2 with the expected three missing-export TS2305
messages, one TS18046 and one TS2345. The checked solution has no type
assertions that bypass these errors and no compiler-error suppressions.

The async check used promise gates (not a timing-dependent delay) to establish
that two callbacks started before cancellation or release. It asserted the
cleanup result and exact error identity, not merely that the terminal rejected.
The task answers had no observed cleanup or cancellation mistakes; omitted
listener installation, ignored signals and non-cooperative sources were not
simulated. The successful cleanup observations therefore apply only to this
cooperative, finite source and mapper; they do not prove other cancellation
patterns are safe.

## Findings and proposed priorities

These are proposals for evidence-driven follow-up, not authorized public API
changes.

1. **P2, type/diagnostic friction (high confidence):** data-last composition
   requires callback annotations in F while the receiver supplies context in the
   Symbol arm. Reproduce with the intentional probe; evaluate inference
   improvements against the existing consumer narrowing contracts. A friendlier
   async incompatibility diagnostic may also be useful, but cannot create async
   support.
2. **P2, documentation/discoverability (high confidence):** README's basic
   Symbol example and async lifetime guidance are useful, but there is no
   corresponding short functional start or operation-coverage table. Promote a
   paired filter/reducer/lazy example from the consumer fixtures and explain
   explicitly that join and async require Symbols, `pipe` supports four stages,
   and `LAZY` must precede expensive transforms to avoid eager work. Link the
   cancellation pattern (signal forwarding plus source cleanup). Do not build a
   new website as part of this finding.
3. **P2, API surface gaps (high confidence of missing exports; low confidence
   of desirability of new ones):** join and async adapters are absent; specialized
   numeric aggregation has a reducer substitute. Distinguish missing convenience
   functions from missing capabilities. If future participant evidence supports
   parity, prioritize the workloads that otherwise need hybrid expressions
   before adding aliases for operations with adequate substitutes. The direct
   four-stage pipe limit is an additional composition constraint, not an
   observed correctness failure.

No runtime correctness defect in the supported solutions was observed.
Neither the runtime API nor its recommended primary syntax was changed.

## Validity and follow-up

- **Sample:** zero human participants, two AI evaluators across the initial
  and separately timed assessments, no recruitment or external communication.
  Prior knowledge of TypeScript was high;
  no novice behavior, confidence, learning curve or satisfaction was measured.
- **Order:** tasks F → A → J → L → C, Symbol before functional in each task.
  The same evaluator reused earlier discoveries; the functional arm could
  leverage the Symbol answer, especially in J/C. There was no counterbalancing.
- **Completion time:** the initial assessment shared source reading and
  batch verification and did not measure per-arm times. The initial worker
  took 2 minutes 46 seconds for preparation, answers, verification and report.
  The follow-up recorded actual start/end timestamps for all ten independent
  answer files, plus the cancellation assertion audit, with alternating
  first-arm order and explicit lookup observations. See
  [timed/RESULTS.md](./timed/RESULTS.md) for the observations and limitations.
  Neither process duration nor the per-arm AI elapsed times are human
  productivity or runtime-latency scores.
- **Evidence:** actual strict compiler results and deterministic runtime
  assertions support correctness for this small set. Deliberate invalid
  attempts measure diagnostic availability, not the incidence of novice errors.
  No independent native/competitor control was run; no productivity comparisons
  with such APIs are claimed.
- A later study should recruit only after owner authorization, collect
  participants' TS/query-library experience and the protocol's observation
  fields, rotate tasks and alternate arms, and report completion times,
  failures and uncertainty separately from API coverage.
