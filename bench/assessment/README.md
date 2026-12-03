# Task-based API assessment (#79)

Protocol defined before executing the answers. This is a bounded usability
assessment, not a performance benchmark, experiment with participants, or
decision to replace either API.

## Task cards

Provide the same inputs, output oracle and behavioral conditions to both arms.
Allow public package exports, standard TypeScript and native operations; classify
native or Symbol escape hatches in the functional arm rather than counting those
as functional operator support.

| Task | Input and goal | Success criterion |
| --- | --- | --- |
| F — Filter | `{a: "cat", b: 2, c: "owl", d: ""}` (string or number). Retain strings and project their length with original keys. | `[[ "a", 3 ], ["c", 3], ["d", 0]]`; inferred result must be `[string, number][]` without assertions. |
| A — Aggregate | `{a: 4, b: 1, c: 7}`. Sum all values. | `12`, and `0` for empty input. |
| J — Join | Outer `{a: 1, b: 9}`, inner `{x: 1, y: 1, z: 3}`. Left join numbers by equality, emitting each matching inner key with its value, and `null` when no match exists. | `[["a/x",1],["a/y",1],["b/none",null]]` in encounter order with unique output keys. |
| L — Lazy prefix | `{a: 1, b: 2, c: 3, d: 4, e: 5}`. Select even numbers and return the first match multiplied by ten, by key. | No callback before terminal; result `[["b",20]]`, predicate visits `["a","b"]` and mapper visits `["b"]`. Repeat terminal on the same view and verify repeated work. |
| C — Async cancellation/concurrency | Fresh keyed async query over `[["a",1],["b",2],["c",3]]`. Map with max concurrency 2 in input order, forwarding cancellation to external work. Test normal completion and abort after both initial callbacks start. | Normal values `[10,20,30]`, peak running callbacks 2; abort rejects with the exact reason, forwards it to both active callbacks, closes source once and leaves no running callback. |

## Protocol and observation form

- Target checkout: `@ilokesto/queryable` 0.1.3, commit
  `ca333d5222e1672ab1e78b5c11b5595f05f24252`. Compile declarations/runtime from the
  current source; record actual Node, TypeScript and pnpm versions in results.
- Use README, `tests/fixtures/consumer/{migration-example,family-examples,functional}.ts`,
  then public declarations/source for clarification. There is no documentation
  website. Record where an operator or limitation was discovered.
- For each task record arm, task ID, elapsed completion time from reading to a
  passing type/runtime check (or stop time if blocked), correctness checks,
  import names/paths, lookups, compiler diagnostics and resolution, blockers,
  fallback, cancellation/cleanup errors and their consequences.
- Classify outcomes separately as direct support, alternate functional operation,
  hybrid fallback or unsupported. Record success against the oracle independently
  from API coverage. Do not rank by source lines or by execution latency.
- Planned heuristic order: F, A, J, L, C; Symbol expression before functional
  expression on each task, then compiler/runtime verification of all tasks.
  This is a convenience order and is biased toward later attempts.
- If actual participants are recruited later, use the task cards without answer
  fixtures, alternate which arm comes first and rotate task order across
  participants, record prior TS/query experience, and independently time each
  attempt (including lookups and corrections). Obtain owner permission before
  recruitment or external communication.
- The current evaluator is an AI coding agent familiar with TS, source and
  fixtures. A shared reading phase and batch verification preclude unbiased
  individual completion times. Explicitly record unmeasured fields as such; do
  not present source inspection or automated checks as new-user observations.

## Reproduce

Run from the repository root with its installed dependencies and required
toolchain. `tasks.ts` uses package self-reference imports (including the
`/operators` subpath), so the build is necessary. These commands neither change
the manifest nor run the performance benchmarks.

```sh
pnpm build
pnpm exec tsc --ignoreConfig --noEmit --strict --noUncheckedIndexedAccess --exactOptionalPropertyTypes --verbatimModuleSyntax --noUnusedLocals --noUnusedParameters --target es2024 --module nodenext --types node bench/assessment/tasks.ts
node bench/assessment/tasks.ts
```

Run this separately; nonzero exit is expected. It captures intentional
unsupported-API and inference attempts, not a failure of the passing answer
fixture. Do not include it in a normal build.

```sh
pnpm exec tsc --ignoreConfig --noEmit --strict --noUncheckedIndexedAccess --exactOptionalPropertyTypes --verbatimModuleSyntax --noUnusedLocals --noUnusedParameters --target es2024 --module nodenext --types node bench/assessment/diagnostics.ts
```

See [RESULTS.md](./RESULTS.md) for the observed checks and interpretation.
The follow-up [separately timed assessment](./timed/RESULTS.md) records ten
additional standalone attempts by another AI evaluator, including per-arm
wall-clock times, lookup evidence and reproduction commands. It does not
replace the initial shared diagnostic and correctness assessment.
