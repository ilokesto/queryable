# Short lazy fusion investigation (#74)

Baseline: Queryable checkout `4e83ce15b33d18c670014bf82ee48c831936b7d0`.
Node 24.22.1, V8 13.6.233.17-node.58, pnpm 12.25.1; Darwin 27.2.0 arm64,
Apple M4 Pro (12 logical CPUs, 24 GiB RAM). Runtime API and callback
semantics must remain unchanged.

## Method

The [`fusion-short.mjs`](./fusion-short.mjs) harness compares the current
compiled implementation with a **direct control**: a temporary copy of that
same build which replaces only `fuseWhere` and `fuseMap` with the existing
`defer(filterEntries, ...)` and `defer(mapEntries, ...)` generators. This
isolates fusion from the many other changes since the October #9 benchmark;
it does not make the old package revision a proxy for today's direct path.

The 84 distinct cases alternate WHERE and MAP at depths 0, 1, 2 and 16, on
one row or 10,000 rows, with all outputs or the first five. Record input
is a prepared Queryable; sequence input is a prepared, stably sorted
materialized sequence, removing record-key enumeration from the hot path.
The predicate retains even final digits of original keys; the mapper adds
one. A one-row source yields an accepted entry. The empty-source startup
case measures consumption overhead with no callbacks.

Four distinct boundaries avoid attributing the entire query to fusion:

- `construct`: create the lazy chain only, retaining the returned queries.
- `startup`: repeatedly consume the prepared empty chain with no callbacks;
  this includes iterator preparation and empty terminal completion.
- `consume`: reuse a prepared chain; measures iteration preparation, callback
  execution and materialization of original-key entries.
- `end-to-end`: create the chain and consume it. Raw input creation and
  construction of the underlying Queryable or sorted sequence are excluded
  in all cases.

An independent per-entry oracle validates exact entries, callback order,
counts, no callbacks on construction, and repeated consumption before
timing. Seven time samples follow four warmups; explicit GC is outside a
timed batch. Fresh sequential children run two complete passes in reversed
case and implementation order. Batches retain outputs and report
microseconds per query. The separate CPU profiler uses V8's 100 μs sampling
interval and records self-sample counts by frame, not allocations or
unprofiled execution times. The benchmark runs outside correctness gates.

## Baseline against direct execution

[`fusion-short-baseline.json`](./fusion-short-baseline.json) contains 336
measurements (84 cases × 2 variants × 2 passes) and eight separate CPU
profile summaries. All correctness probes passed. Selected medians, μs per
query, pass 1 / pass 2:

| Source / depth / consumption / boundary | Current fusion | Direct control |
| --- | ---: | ---: |
| 1-row sequence, 0, full, construct | 0.007 / 0.006 | 0.006 / 0.007 |
| 1-row sequence, 1, full, construct | 0.031 / 0.016 | 0.019 / 0.016 |
| 1-row sequence, 2, full, construct | 0.044 / 0.048 | 0.031 / 0.036 |
| 1-row sequence, 16, full, construct | 0.357 / 0.372 | 0.070 / 0.084 |
| Empty sequence, 2, full, startup | 0.102 / 0.114 | 0.118 / 0.132 |
| 1-row sequence, 2, full, consume | 0.291 / 0.305 | 0.294 / 0.290 |
| 1-row sequence, 2, prefix, end-to-end | 0.656 / 0.484 | 0.393 / 0.410 |
| 10k sequence, 2, prefix, consume | 0.941 / 0.956 | 0.796 / 0.828 |
| 10k sequence, 2, prefix, end-to-end | 1.021 / 0.988 | 0.864 / 0.999 |
| 10k record, 2, prefix, end-to-end | 428.196 / 462.875 | 413.650 / 474.242 |
| 10k sequence, 2, full, consume | 302.592 / 323.546 | 389.458 / 371.204 |
| 10k sequence, 16, full, consume | 738.712 / 792.863 | 1,545.517 / 1,614.354 |

The short prepared sequence prefix is slower than direct traversal in both
passes (about 18% and 15%), and a one-row sequence prefix has higher
end-to-end medians. The historical record prefix's reported 41.4% regression
is **not reproduced as a consistent record end-to-end penalty** on this
matrix: the two record medians change direction, and record enumeration
dominates. Empty startup is not slower than direct for two stages. It would
be inaccurate to blame the entire prefix difference on iterator compilation.

CPU sampling localizes work rather than proving the cost of individual
allocations. In the 10k two-stage prepared sequence prefix, current fusion
has 918 `fusedEntries` and 306 first-stage continuation self samples out of
3,844; direct uses `filterEntries` (765) and `mapEntries` (678) out of 3,711.
For empty startup, current fusion has 510 `fusedEntries` and 203
`Plan[Symbol.iterator]` self samples (3,875 total). Construction's profile
is dominated by the inlined `build`/`profile` frames and garbage collection;
sampling cannot assign every allocation to a specific source line. For
the 16-stage full sequence, direct spends 3,461 of 4,153 self samples in
the nested map/filter generators; current fusion spends most of its samples
in continuation links, `fusedEntries`, callbacks and terminal output.

Source inspection identifies two candidate mechanisms: the first stage
eagerly creates a `Plan`, an unused-at-multi-stage-consumption direct wrapper
and a compilation closure; fused traversal also resets and writes an
output tuple slot for each visit. There is a measured benefit to fusing
large full traversals even at depth 2, so a universal stage-count threshold
is not justified by these results.

## Candidate screening and decision

Three candidates were compiled separately and screened on focused cases
with two reversed passes; [raw screening samples](./fusion-short-screening.json)
retain all 122 child measurements and compiled fusion module hashes.

- **A:** return the internal tuple from the typed continuation instead of
  maintaining a per-consumption output slot. Two-stage prepared prefix
  improved from 0.947 / 1.005 to 0.900 / 0.952 μs, but end-to-end prefix
  did not improve (0.971 / 1.045 versus 0.976 / 1.066 μs), and the one-row
  prefix regressed (0.564 / 0.609 versus 0.613 / 0.622 μs). Rejected.
- **B:** store a direct iterator factory on the first `Plan`, eliminating
  its additional `Deferred` object and captured arguments array. Keep the
  original continuation implementation for multi-stage consumption.
  Focused full construction at depth 2 improved from 0.045 / 0.045 to
  0.036 / 0.041 μs; at depth 16, from 0.343 / 0.367 to 0.134 / 0.144 μs.
  Large prepared full traversal remained comparable.
- **C:** combine A and B. The extra A change did not show a repeatable
  advantage over B in the prefix cases and had a slower second-pass
  two-stage full-traversal median (358.179 μs versus B's 304.467 μs).
  Rejected in favor of the smaller change.

**Adopt B only.** A first stage still uses the original direct generator.
Its factory is invoked anew for each iterator, and a multi-stage plan
still drops that single-stage path and compiles fresh continuation links.
No decision depends on data size, current callback values, requested limit
or an arbitrary stage threshold. The `defer` helper for other operators
is unchanged.

## Final three-way comparison

[`fusion-short-candidate.json`](./fusion-short-candidate.json) contains 504
measurements (84 cases × 3 variants × 2 passes) and 12 separate CPU profile
summaries. All exact-entry and callback-trace probes passed. Selected medians,
μs per query, pass 1 / pass 2:

| Source / depth / consumption / boundary | Baseline | Direct control | Candidate B |
| --- | ---: | ---: | ---: |
| 1-row sequence, 1, full, construct | 0.038 / 0.037 | 0.011 / 0.012 | 0.026 / 0.026 |
| 1-row sequence, 2, full, construct | 0.053 / 0.046 | 0.031 / 0.032 | 0.041 / 0.040 |
| 1-row sequence, 16, full, construct | 0.371 / 0.365 | 0.077 / 0.075 | 0.146 / 0.215 |
| Empty sequence, 2, full, startup | 0.114 / 0.110 | 0.123 / 0.127 | 0.109 / 0.110 |
| 1-row sequence, 1, full, consume | 0.245 / 0.246 | 0.241 / 0.246 | 0.249 / 0.240 |
| 1-row sequence, 2, prefix, end-to-end | 0.626 / 0.544 | 0.459 / 0.417 | 0.577 / 0.494 |
| 10k sequence, 2, prefix, consume | 0.957 / 0.931 | 0.891 / 0.894 | 0.987 / 0.919 |
| 10k sequence, 2, prefix, end-to-end | 1.051 / 1.058 | 0.960 / 0.887 | 1.012 / 0.987 |
| 10k record, 2, prefix, end-to-end | 437.417 / 424.150 | 494.733 / 401.637 | 478.812 / 388.525 |
| 10k sequence, 2, full, consume | 315.479 / 311.446 | 466.583 / 432.417 | 321.033 / 311.992 |
| 10k sequence, 16, full, consume | 796.633 / 769.592 | 1,565.317 / 1,615.158 | 751.629 / 766.250 |
| 10k record, 16, full, consume | 1,626.442 / 1,559.796 | 2,788.475 / 2,717.950 | 1,626.913 / 1,513.025 |

Candidate B lowers the two-stage chain construction medians by approximately
23% / 14%, and the small prefix end-to-end medians by 8% / 9%. The
large-sequence prepared prefix remains slightly slower than direct in both
passes; the candidate's difference vs baseline changes sign. Large
two-stage full consumption remains materially faster than unfused direct
consumption, as does the depth-16 full traversal. Thus B addresses preparation
allocation overhead without abandoning fusion; it does **not** eliminate
all short-prefix execution overhead.

Across all 84 cases, 32 candidate medians were lower in both passes and
11 were higher in both. No case was more than 10% slower in both passes;
this is a descriptive observation, not a statistical non-inferiority
test or a correctness threshold. Very small construction measurements have
substantial relative variance (depth-16 construction standard deviations
0.212 / 0.239 μs for baseline and 0.113 / 0.155 for candidate). The large
record prefix remains enumeration-dominated with inconsistent directions.
The reports retain all observations, including slower samples. Timing
alone cannot quantify eliminated transient allocation or demonstrate
browser/other-machine improvements.

## Reproduction

Use the pinned Node and pnpm versions in the repository. Before modifying
the original baseline, build it to a separate directory (or use its
clean checkout). From the candidate checkout:

```sh
pnpm install --frozen-lockfile
pnpm exec tsc --outDir /tmp/queryable-fusion-candidate
node --expose-gc bench/fusion-short.mjs \
  --baseline /tmp/queryable-fusion-baseline/index.js \
  --output /tmp/fusion-short-baseline.json
node --expose-gc bench/fusion-short.mjs \
  --baseline /tmp/queryable-fusion-baseline/index.js \
  --candidate /tmp/queryable-fusion-candidate/index.js \
  --output /tmp/fusion-short-candidate.json
```

Pass `--smoke` with a temporary output path to verify the harness without
making performance claims. The focused screening used `--module
<compiled-index.js> --child <case-id>` for each module/case in forward and
reverse order, with the same timing setup. The raw reports preserve the
actual script and compiled module hashes. Run these commands with no
other benchmark or compiler measurements active; OS scheduling and CPU
frequency remain uncontrolled.

## Behavioral verification

The unchanged fusion, fusion-performance and contract suites passed
77 tests across three files on the candidate. They cover exact
callback order/count, original keys, opaque and stored `undefined` values,
thrown-value identity, live lazy mutation, branching, replay/reentrant and
interleaved consumers, early return and cleanup/error precedence, barriers
and eager group snapshots. The benchmark independently validates all
measured entry/trace results twice. No timing assertion was added to tests.

The final combined #74/#78 tree passed `pnpm check` on Node 24.22.1 / pnpm
12.25.1: source typecheck, build, 957 unit tests (31 files), test-project
typecheck, JSDoc and 75 tooling tests, including packed consumers. An earlier
full-check watcher expired after unit tests; the packed gate was then
verified separately and the full check rerun with a retained transcript,
exiting 0.
