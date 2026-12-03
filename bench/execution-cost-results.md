# Representative execution cost investigation (#76)

Baseline: `35b5aead801005a093729ef5d785bf3945433e5d` (includes the
accepted #74 fusion and #75 PICK changes). No changes to either of those
mechanisms are included here.

## Profile-guided decisions

Eight independent CPU/allocation profiles of representative synchronous
workloads revealed:

* Factory VALUES traverses `managedEntries`, `validatedEntries` and
  `checkedEntries`. The latter had copied each already-owned validated
  tuple a second time. The baseline sampled approximately 408 MB of
  allocation during 140 full 8,192-entry traversals, with about 118 MB
  attributed to `validatedEntries` and 117 MB to `checkedEntries`.
* Materialized sequence VALUES, KEYS and ENTRIES use `Array.from` with
  a mapping callback on each entry, incurring iterator/callback
  overhead even without any user work. ENTRIES must still clone tuples.
* Numeric and grouped folds, eager record property assignment, and lazy
  record entry creation also appeared in CPU profiles. Indexing normalized
  tuples in every fold gave mixed/noisy effects and no compelling allocation
  reduction; it was rejected rather than changing unrelated helpers.
  Record key enumeration/tuple traversal remains necessary for live inputs.
  No new key cache or memoization is proposed.

The accepted change forwards the already-copied validated tuple in the
streaming `first`/`error` collision policies and uses direct indexes in
both streaming and buffered `last` branches. It retains the original
source validation and `managedEntries` iterator boundary. It also
collects VALUES, KEYS and ENTRIES using a single direct for-of loop, without
the Array.from mapper callback; ENTRIES still makes a fresh tuple per result.
There is no extra materialization, change to callbacks or cancel/cleanup
semantics, or new runtime dependency.

## Measurement method

Node 24.22.1, pnpm 12.25.1, V8 version and platform recorded in
[`execution-cost-evidence.json`](./execution-cost-evidence.json);
Apple M4 Pro, Darwin arm64. Run from the repository against individually
built distributions:

```sh
node --expose-gc bench/execution-cost.mjs /path/to/baseline/dist /tmp/exec-base.json profile
node --expose-gc bench/execution-cost.mjs /path/to/candidate/dist /tmp/exec-candidate.json profile
node --expose-gc bench/execution-cost.mjs /path/to/baseline/dist /tmp/exec-base-repeat.json profile
```

The matrix contains 102 cases per build: 256 and 8,192 rows, eager record,
materialized ordered sequence, lazy record, and factory sequence. Includes
VALUES, ENTRIES, KEYS, TO_SET, TO_OBJECT, COUNT, cheap and costly REDUCE/STATS,
grouped counting/reduction, lazy chain construction, consumption of a
prebuilt chain, and eager chain construction plus execution. Inputs are
created outside timing. Exact native-oracle output is checked before and
after each case. Warmup is one batch; five measured serial batches, explicit
GC outside the timing interval, `max(12, ceil(80000 / size))` operations
except cheap construction and materialized COUNT (5,000). The expensive
selector performs 24 integer mixing iterations per entry. No timings
or memory values are correctness assertions.

Run order: baseline, `entryReuse` (just normalized tuple reuse), `indexed`
(entry reuse plus broad terminal and fold indexing), `direct` (entry reuse
plus direct collectors, broader indexing reverted), baseline repeat.
All five runs validated all 102 cases. We compare the 10 pooled baseline
samples with five final direct samples.

## Observed results

For the six collection cases per source (two sizes × three terminals),
median relative time changes and ranges:

| Source | Median | Range |
| --- | ---: | ---: |
| Record | -15.6% | -21.5% to -6.6% |
| Materialized ordered | -54.3% | -56.8% to -52.2% |
| Lazy record | -15.6% | -17.3% to -10.8% |
| Factory | -11.3% | -13.8% to -8.6% |

All 24 targeted collection cases measured faster. At 8,192 rows,
12 operations per batch:

| Source/terminal | Baseline ms | Direct ms | Change |
| --- | ---: | ---: | ---: |
| Record VALUES | 8.539 | 7.570 | -11.3% |
| Record ENTRIES | 8.747 | 7.706 | -11.9% |
| Record KEYS | 7.731 | 7.224 | -6.6% |
| Ordered VALUES | 1.701 | 0.734 | -56.8% |
| Ordered ENTRIES | 1.899 | 0.836 | -56.0% |
| Ordered KEYS | 1.594 | 0.733 | -54.0% |
| Lazy record VALUES | 8.251 | 7.182 | -13.0% |
| Lazy record ENTRIES | 8.705 | 7.363 | -15.4% |
| Lazy record KEYS | 8.083 | 7.213 | -10.8% |
| Factory VALUES | 11.038 | 9.515 | -13.8% |
| Factory ENTRIES | 11.389 | 10.027 | -12.0% |
| Factory KEYS | 10.972 | 9.670 | -11.9% |

Untargeted workloads varied. At 8,192 rows, factory COUNT was -2.7%,
cheap REDUCE -1.5%, expensive REDUCE -2.1%, cheap STATS +0.9%, expensive
STATS -3.0%, grouped REDUCE +11.6%, and grouped COUNT -5.1%.
At 256 rows the lazy prebuilt-chain full consumption and eager combined
chain changed -9.7% and -4.0%; at 8,192 rows they changed +2.7% and +4.6%.
Construction alone measured -5.2% and -6.1%, but no construction mechanism
was changed. Neither the improvement nor regression of these controls is
claimed causal; fixed case order, JIT state, GC and scheduling affect
the measurements. We accept only the directly targeted improvements,
not a whole-library speedup or general performance guarantee.

## Allocation profiles

The separate inspector runs use 140 full operations of 8,192 rows with
12 warmups, 32 KiB sampling including objects collected by minor and major
GC. These are sampling estimates, not exact counts, peak RSS, or retained
memory. Establishing peak live memory would require separate instrumentation.

| Profile | Baseline bytes | Entry reuse | Indexed trial | Direct final | Baseline repeat |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ordered VALUES | 84,908,168 | 81,846,600 | 83,517,848 | 80,247,336 | 84,428,888 |
| Ordered ENTRIES | 154,019,072 | 154,264,224 | 157,926,224 | 150,703,976 | 159,599,384 |
| Factory VALUES | 408,115,048 | 347,399,592 | 335,904,784 | 337,866,880 | 415,089,056 |
| Lazy chain consume | 212,994,200 | 211,732,448 | 214,255,736 | 212,921,296 | 214,184,232 |
| Eager combined chain | 221,933,424 | 220,905,640 | 222,652,584 | 217,547,936 | 224,259,400 |

Factory VALUES sampled allocation estimates fell approximately 17–19%;
`checkedEntries` alone went from 116,675,384 to 45,181,912 sampled
bytes. The change does not eliminate the first snapshot or managed
iteration. Ordered VALUES and ENTRIES allocations changed modestly
despite much larger timing changes. Native iteration/callback machinery
and output creation remain; the direct loop removes overhead without
reusing caller-visible mutable arrays. The expensive and grouping
profiles are retained as negative evidence for broad changes.

The evidence contains all raw per-batch samples, before-GC heap deltas,
post-GC retained deltas, profile self-time/allocation summaries and hashes,
and built module hashes for all five variants (40 separate profiles).
Pre-GC heap is a snapshot of currently uncollected allocations, not peak
memory; post-GC deltas are not total allocation. Full profiles were
retained in `/tmp/queryable-exec76-*` on the measurement host and can be
regenerated. Async runtime was not modified or included in this synchronous
matrix; existing async cleanup/cancellation tests remain part of the full
gate.

## Compatibility

New public regressions run all three collision policies with an upstream
generator that reuses a mutable tuple, a stored undefined, a special key
and a shallow object reference. Results retain snapshots even after a
consumer edits an emitted tuple, and repeat consumptions remain live.
Existing tests cover callback order, thrown-value and cleanup precedence,
iterator return, cancellation, early termination, independent/reentrant
consumption and packed declarations. The full `pnpm check` passed:
961 unit cases, 75 tooling cases, source/test types, build and JSDoc.
