# #79 — separately timed AI heuristic attempts

Target: `@ilokesto/queryable` 0.1.3, checkout
`ee6dd29a8099300f0b319df8fe30a3ed0453882e` (not the originally specified
`ca333d5`); Node 24.22.1, pnpm 12.25.1, TypeScript 6.0.3.
One AI coding agent, no human participants or external communication. The
five task cards in the assessment README supplied the inputs and oracles;
the existing assessment solution, diagnostic and results files were not read.
The separate shared setup was to read the cards and manifest, check tool
versions, and build current declarations and runtime once (`pnpm build`).
No shared answer fixture was used.

## Clock evidence and correctness

Host wall clock: UTC, 2026-12-03. These are actual timestamps returned by
`datetime.datetime.now(datetime.timezone.utc)` in the agent's persistent
Python tool kernel. Each start precedes the attempt's directed API lookup
and source writing; each initial stop follows receipt of the successful
standalone `tsc && node && echo PASS` command result. Elapsed is the timestamp
difference rounded to milliseconds, including reasoning, reading, patching,
tool calls, compiler/runtime startup and execution, not just typing.

| Order | File (without `.ts`) | Start UTC | Initial pass UTC | Seconds | Oracle | Coverage |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | F-symbol | 00:28:34.903265 | 00:28:45.674264 | 10.771 | Pass | Direct |
| 2 | F-functional | 00:28:45.674278 | 00:28:54.693895 | 9.020 | Pass | Direct |
| 3 | A-functional | 00:28:54.693965 | 00:29:03.553705 | 8.860 | Pass | Alternate functional operation |
| 4 | A-symbol | 00:29:03.553719 | 00:29:11.560204 | 8.006 | Pass | Direct |
| 5 | J-symbol | 00:29:11.560219 | 00:29:20.950061 | 9.390 | Pass | Direct |
| 6 | J-functional | 00:29:20.950074 | 00:29:32.929560 | 11.979 | Pass | Hybrid |
| 7 | L-functional | 00:29:32.929573 | 00:29:44.087628 | 11.158 | Pass | Direct |
| 8 | L-symbol | 00:29:44.087644 | 00:29:54.862621 | 10.775 | Pass | Direct |
| 9 | C-symbol | 00:29:54.862636 | 00:30:12.925793 | 18.063 | Pass (audit below) | Direct |
| 10 | C-functional | 00:30:17.358935 | 00:30:35.261343 | 17.902 | Pass (audit below) | Hybrid |

The two C attempts initially asserted deep strict equality of the two
forwarded errors. Post-pass review identified that this did not prove
reference identity, so both were tightened to individual strict identity
assertions. The separate joint audit began at 00:30:42.553422; the revised
Symbol passed at 00:30:52.072546 and functional at 00:30:53.180846. This audit
cost 10.627 s overall; elapsed from the respective original starts to final
verified passes was 57.210 s and 35.822 s, including intervening other-arm
work and audit overhead. Do not compare these latter values as independent
attempt durations. The initial files already checked exact terminal rejection
identity. Both retained files now check exact forwarding identity as well.

## Attempt observations

All source files import `node:assert/strict`. In the table, **root** means
`@ilokesto/queryable`; **ops** means `@ilokesto/queryable/operators`.
Declaration filenames refer to `dist/`. Concrete source lookups are
listed as distinct declaration-file reads within each attempt.

| Attempt | Root imports | Ops imports | Declaration lookups | Observed result and decisions |
| --- | --- | --- | --- | --- |
| F-symbol | createQueryable, WHERE, MAP, ENTRIES | — | 3: index, shape, predicates | Explicit union source; inferred guard and mapper; inferred entries assignable to `[string, number][]` without assertion; empty string retained. |
| F-functional | createQueryable | pipe, where, map, entries | 1: functional | Annotated callback parameters from data-last signatures; no result annotation/assertion; same compile-time assignment and oracle. |
| A-functional | createQueryable | pipe, reduce | 1: functional | No dedicated sum exported; use fold with numeric zero, passing 12 and empty 0. |
| A-symbol | createQueryable, SUM | — | 1: index | Dedicated SUM selector; same two assertions. |
| J-symbol | createQueryable, LEFT_JOIN, ENTRIES | — | 1: joins | Discriminated match and explicit projected key; ordered full oracle and key uniqueness. |
| J-functional | createQueryable, LEFT_JOIN | pipe, entries | 2: functional, index | Functional export list lacks join; wrap Symbol LEFT_JOIN in pipe, functional terminal; same order and uniqueness. |
| L-functional | createQueryable | pipe, lazy, where, map, limit, entries | 1: functional | Four-stage repeatable view; entries consumed twice, with no eager callbacks and exactly the required visits each time. |
| L-symbol | createQueryable, LAZY, WHERE, MAP, LIMIT, ENTRIES | — | 1: index | Same repeatability assertions using Symbols. |
| C-symbol | createAsyncQuerySequence, MAP_CONCURRENT, VALUES | — | 2: async, concurrency | Ordered bounded map; gate second callback to finish first and verify ordered output, peak 2, one close and zero running; abort only after both start, exact rejection and forwarded identities. |
| C-functional | createAsyncQuerySequence, MAP_CONCURRENT, VALUES | pipe | 3: functional, index, async | No functional async map/terminal in declaration list; use Symbol stages wrapped in generic pipe; otherwise same independent gated oracle. |

All ten initial strict compiler/runtime commands succeeded on first invocation;
no compiler diagnostics, runtime errors, blocked attempts or failed revisions.
The post-pass C assertion-strengthening revision also passed first invocation
for each file. No cleanup or cancellation error was observed; C executes
normal and abort scenarios with fresh sources, explicitly checks a single
source close and waits for cooperative callbacks to stop. No cancellation
scenario applies to the synchronous cards. The functional solution covers
three cards without Symbols (one via alternate reduce), and two only with
Symbol escape hatches; passing the oracle does not establish direct API
support on those two.

## Limitations

This is AI task-completion timing, not a user study, benchmark latency, or
causal comparison. Task order was F, A, J, L, C, alternating the first arm:
Symbol, functional, Symbol, functional, Symbol. The same agent knew TypeScript
and retained both API and task-oracle familiarity across attempts; the first
F reads exposed broad declaration lists, including operators used later,
while subsequent starts precede the task-specific lookups. Later attempts
can reuse reasoning (especially the join/lazy/cancellation test designs), and
the two C attempts share the same assertion design in separate files. This is
not a blinded or independent-subject experiment. Setup/build and final report
writing are excluded; directed lookups, compilation/runtime checks (with
warm caches), tool and patch overhead are included. No attempt times are
estimated from source lengths or test execution alone. Do not infer a ranking
from these ten convenience-order observations.

## Reproduce correctness only

From repository root with installed dependencies and the stated toolchain:

```sh
pnpm build
for f in bench/assessment/timed/*.ts; do
  pnpm exec tsc --ignoreConfig --noEmit --strict \
    --noUncheckedIndexedAccess --exactOptionalPropertyTypes \
    --verbatimModuleSyntax --noUnusedLocals --noUnusedParameters \
    --target es2024 --module nodenext --types node "$f" || exit 1
  node "$f" || exit 1
done
```

Each file is standalone and has its expected results embedded in runtime
assertions (plus the F type checks). Re-running these commands verifies the
oracles, not the recorded AI wall-clock durations.
