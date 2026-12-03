# Fused terminal consumption (#110)

**Decision: specialize only complete KEYS consumption of an existing
fused MAP/WHERE plan.** Keep the ordinary KEYS loop, the public iterator
path, VALUES, COUNT, FIRST, REDUCE, and all buffering and async boundaries
unchanged. Wider sink experiments had plausible regressions; do not
ship them just because the fused-only control was faster.

Baseline `116379c745c86575c2b3cd745c86d094d67433e2`, Node 24.22.1,
pnpm 12.25.1, Darwin arm64, Apple M4 Pro.

## Mechanism

After #74 an adjacent MAP/WHERE plan compiles callbacks to a chain
of value/key sinks. `fusedEntries` still constructs an emitted tuple
and yields it to the terminal. #76 replaced several terminal adapters
with direct loops. A single MAP or WHERE uses its own optimized generator
as before. COUNT and FIRST already have materialized-array shortcuts.

The selected source change adds `Plan.consume` to compile an operation's
sink once per consumption and visit the original iterable with `for-of`.
`terminalPlan` uses the existing internal Plan identity test.
Only shared `KEYS` calls the sink, collecting the original key into
a fresh array. All callbacks must still execute, including MAP when
its payload ultimately isn't collected. There is no skip, memoization,
value sentinel, array/record snapshot, duplicate validation elision,
or stage reorder. Nested consumption has its own compiler closure
and result array. If the actual source is a deferred LIMIT/SORT/PICK
or other non-Plan iterable, it uses the original iterator loop. A fused
plan *after* a barrier still iterates that barrier normally.

The new helper is private to implementation modules, not a package
entry-point export. Async is unchanged.

## Method and candidates

```sh
pnpm build
node --expose-gc bench/terminal-consumption.mjs dist /tmp/terminal.json
```

For a direct baseline, build the revision above in a disposable checkout
and use this same harness against the baseline dist. All actual
experimental builds are separately saved and identified by emitted
sync.js/fusion.js SHA-256 in the evidence. Each run has 420 cases:
two reverse-order passes over 128/8,192 rows, three sources
(materialized ordered lazy view, checked external factory, live
record), plain/single MAP/fused WHERE→MAP/fused→LIMIT(5),
cheap and costly callbacks (plain only cheap), five terminals.
Sources and chains are prepared outside timing. Every sampled case
uses an independent native indexed-pair oracle for output, original
key order, and reduction, checks before/after timing, one warmup batch
plus five measured batches of `max(12, ceil(40000 / size))`
operations. GC runs before/after measured batches. FIRST short circuits
in each case. Separate contract probes execute callback traces and
exception/lifetime/ownership cases.

Run order and experimental deltas:

1. **Baseline:** existing implementation.
2. **Sink:** Plan.consume as above. Change KEYS/VALUES/COUNT/REDUCE
   to call `consumeEntries(source, emit)`. On a Plan call its consume;
   otherwise iterate `for (const entry of source) emit(entry[1], entry[0])`.
   Array COUNT shortcut unchanged. Rejected: plain materialized direct
   terminal loops become callback loops (also unnecessary entry reads
   for non-plan COUNT).
3. **Baseline repeat:** the exact initial build.
4. **Guarded:** `consumeEntries` returns false for non-Plan; restore
   the original loop inside each terminal's false branch. Both branches
   share a result captured by the sink. Rejected: materialized plain
   VALUES still slower.
5. **Branch-local:** export internal `terminalPlan`, returning the plan
   or undefined; allocate the sink and its result only in the plan
   branch, leave original variable/loop in fallback. All four full
   terminals try it. The run was broadly slower including unchanged
   FIRST controls; not evidence of a reliable improvement.
6. **Fresh baseline.**
7. **Narrow:** branch-local specialization only for KEYS/REDUCE,
   restore COUNT/VALUES. Fused performance improves but raw materialized
   REDUCE has a possible regression. Reject REDUCE specialization.
8. **KEYS-only:** restore REDUCE too. This is the exact final source.
9. **Final baseline:** original build, with the additional full KEYS
   CPU/heap profile present in both last runs.

`terminal-consumption-evidence.json` retains each run's raw timing,
endpoint memory, profile summaries/hashes, and contract results.
Earlier runs contain 15 profiles, last two 18 each. Profiles are
100 operations at 8,192 rows after 16 warmups, 32 KiB sampling
including collected objects. Full raw profiler files can be
regenerated with the command. Profile totals are sampled allocations,
not exact allocation totals, peak/retained heap or process RSS.

## Baseline and rejected wider changes

8,192 materialized prepared, cheap callbacks, median μs/op pooled
within each run:

| Workload | Initial | Sink | Repeat | Guarded |
| --- | ---: | ---: | ---: | ---: |
| Fused VALUES | 200.23 | 154.60 | 196.45 | 163.97 |
| Fused KEYS | 200.07 | 146.99 | 197.59 | 147.37 |
| Fused COUNT | 186.53 | 134.18 | 184.16 | 133.10 |
| Fused REDUCE | 208.06 | 140.64 | 203.65 | 139.50 |
| Plain VALUES | 63.52 | 120.79 | 63.22 | 96.41 |
| Plain KEYS | 63.46 | 101.21 | 63.26 | 65.08 |
| Plain REDUCE | 66.79 | 90.65 | 69.41 | 71.94 |

Fused materialized VALUES sampled allocation 84.9 MB initial,
44.1 MB sink, 88.0 MB repeat, 44.4 MB guarded; this provides
evidence that skipping the output tuple and generator suspension can
reduce allocations, not that all terminal fallback paths benefit.
Branch-local pass had broad system variability: unchanged materialized
FIRST was ~3× slower on plain inputs vs pooled early baseline.
Reacquired control rather than attributing this to the added branch.
For narrowed KEYS/REDUCE run vs fresh baseline: cheap fused
materialized KEYS 204.12→99.70 μs, REDUCE 207.86→91.82;
factory KEYS 1038.51→872.27, REDUCE 1045.39→864.16;
record KEYS 771.25→647.12, REDUCE 777.20→635.48.
Plain materialized REDUCE was 1.27× time and prefix 1.50×
(tiny absolute prefix time); avoid shipping the uncertain regression.

## Final exact change

KEYS-only vs final baseline, median μs/op:

| Source / rows | Plain baseline → candidate | Single MAP | Fused | Prefix |
| --- | ---: | ---: | ---: | ---: |
| Materialized 128 | 0.958 → 0.960 | 3.084 → 2.683 | 3.396 → 1.960 | 0.504 → 0.540 |
| Factory 128 | 11.188 → 11.419 | 14.840 → 11.980 | 14.685 → 13.071 | 1.581 → 1.668 |
| Record 128 | 5.380 → 5.216 | 8.468 → 6.309 | 7.847 → 6.384 | 2.250 → 2.114 |
| Materialized 8,192 | 66.304 → 69.021 | 206.861 → 76.661 | 201.561 → 109.844 | 1.557 → 1.139 |
| Factory 8,192 | 815.153 → 837.561 | 1072.871 → 856.517 | 1029.811 → 862.108 | 4.128 → 2.845 |
| Record 8,192 | 642.061 → 640.382 | 827.019 → 641.247 | 810.479 → 653.571 | 373.332 → 338.826 |

The 8,192-row full fused improvements are about 46% materialized,
16% factory and 19% record. With costly callbacks:
349.34→216.16, 1166.84→1044.09, 963.37→801.61 μs respectively.
Plain KEYS changes are small (up to about 4% in this comparison).
The prefix is still the original LIMIT/barrier path; do not attribute
its timing differences to direct sink consumption. Non-KEYS workload
median ratios grouped by size and source range 0.982–1.038 overall,
with individual noisy controls from 0.51–1.50. This is a limited
observational comparison, not a guarantee of zero variance.

Full cheap fused KEYS CPU/heap profiles:

| Source | Baseline sampled bytes | KEYS-only sampled bytes |
| --- | ---: | ---: |
| Materialized | 85,817,896 | 41,732,000 |
| Factory | 269,215,752 | 228,457,272 |
| Record | 152,604,664 | 109,895,904 |

Materialized `fusedEntries` CPU self time 10.874 ms in baseline;
candidate `consume` 5.167 ms. Factory checked/managed allocation
remains, as does live record enumeration in record profiles. Estimated
allocation decreases are ~51%, 15% and 28%, respectively. The
profiles include inspector overhead and do not attribute exact
allocation counts to the eliminated tuple.

## Compatibility

All nine measured runs pass the independent native output oracle,
including original key-sensitive REDUCE and FIRST on undefined.
Explicit probes verify per-entry WHERE/MAP callback traces for each
terminal, opaque undefined emission, repeat/reentry with live
mutation, fresh public ENTRIES tuples, SORT barrier, exact thrown
value precedence and close counts. New unit tests protect full fused
terminal traces, cleanup and thrown-value identity (including KEYS).
The existing full suite also covers eager/ordered and async, original
key ordering, payload identity, buffering, factory policies, no
premature evaluation, shared methods and packed consumers.

No runtime dependencies, arbitrary thresholds, package version
change or new public API. Only adopt the exact KEYS specialization
after the full quality gate. Further broad sink work would need
a separate measured improvement without fallback regressions.
