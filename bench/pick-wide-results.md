# Sequence PICK lookup and allocation investigation (#75)

Baseline: `29a79106bd2e7420fad5083a061d3cfec7d5a863`.
Accepted candidate: use one insertion-ordered Map initialized with a private
missing-value Symbol. Update only requested keys while consuming the entire
source, then emit the Map's fresh entry tuples except missing slots.

## Mechanism and contracts

The old implementation allocated a requested-key Set and a matched-value Map,
then performed `has/get/delete` on every requested result. V8 CPU profiling
of wide requests identifies `pickEntries` as the dominant sampled frame.
The new Map retains request order (including first occurrence of a repeated
key), bounds storage to distinct requested keys, and replaces Set plus matched
Map with one lookup structure. A private Symbol is distinct from stored
`undefined` and any consumer value, including Symbols with the same description.
The source is still consumed fully before the first output. No early termination,
memoization, size estimate, or threshold is used. The Map iterator yields fresh
tuples; these can be forwarded without creating a second tuple, after excluding
the private marker.

## Reproduce

Node 24.22.1, pnpm 12.25.1, Apple M4 Pro Darwin arm64. Build the baseline
and candidate separately with the pinned compiler; keep their `dist` directories.

```sh
node --expose-gc bench/pick-wide.mjs /path/to/baseline/dist /tmp/pick-base.json profile
node --expose-gc bench/pick-wide.mjs /path/to/candidate/dist /tmp/pick-candidate.json profile
node --expose-gc bench/pick-wide.mjs /path/to/baseline/dist /tmp/pick-base-repeat.json profile
node --expose-gc bench/pick-wide.mjs /path/to/baseline/dist /tmp/pick-base-narrow profile-narrow
node --expose-gc bench/pick-wide.mjs /path/to/candidate/dist /tmp/pick-candidate-narrow profile-narrow
```

The harness validates exact requested-order entries against a native Map
oracle twice per case, then times fresh PICK chains and ENTRIES on a prebuilt
sorted sequence or its lazy view. Source construction and sorting are excluded.
Sizes: 128, 2,048, 16,384. Requested ratios: 0, 0.2%, 10%, 50%, 100%;
nonzero request counts are at least one. Each includes clean and duplicate/
absent-key requests, special keys and stored undefined. Each mode has five
serial batch samples with explicit GC outside timing; 60 cases per build.
Iterations per batch are `max(8, ceil(200000 / size))`.
The independent phase microbenchmark measures preparation, full scan and
emission using arrays, not public chains. The first single-Map trial used
an extra result tuple; the selected variant forwards the iterator tuple.

## Results

The run order was baseline, first candidate, refined candidate, baseline repeat.
Baseline medians pool ten samples, candidate medians use five.
All four public-chain passes return checksum 26,296,632 and equal oracle
results; timings are descriptive and not a test gate.

Each row summarizes the percentage difference of the 12 case medians at
that ratio (three sizes, two modes, two request shapes):

| Request ratio | Median change | Observed range |
| --- | ---: | ---: |
| Empty | -3.7% | -11.2% to +3.4% |
| 0.2% | -6.0% | -48.0% to +7.2% |
| 10% | -12.9% | -22.6% to -5.4% |
| 50% | -24.1% | -31.7% to -20.5% |
| 100% | -28.0% | -35.4% to -23.2% |

The conspicuous 48% narrow outlier is sensitive to a slower baseline
repeat; do not claim that magnitude as a stable narrow improvement.
Every 50% and 100% case measured faster in this comparison.
At 16,384 rows with absent and repeated keys, median batch times:

| Ratio | Mode | Baseline ms | Refined ms | Change |
| --- | --- | ---: | ---: | ---: |
| 0 | Eager | 1.881 | 1.945 | +3.4% |
| 0 | Lazy | 1.942 | 1.946 | +0.2% |
| 0.2% | Eager | 4.967 | 2.583 | -48.0% |
| 0.2% | Lazy | 3.039 | 2.887 | -5.0% |
| 10% | Eager | 6.142 | 5.313 | -13.5% |
| 10% | Lazy | 6.009 | 5.007 | -16.7% |
| 50% | Eager | 20.347 | 13.896 | -31.7% |
| 50% | Lazy | 18.253 | 12.691 | -30.5% |
| 100% | Eager | 37.858 | 25.322 | -33.1% |
| 100% | Lazy | 35.646 | 24.027 | -32.6% |

The phase diagnostic for 16,384 rows, 100% noisy request (first baseline
run, 13 iterations, median of five batches) distinguishes the earlier
Set+Map from the first single-Map trial:

| Variant | Prepare ms | Scan ms | Emit ms |
| --- | ---: | ---: | ---: |
| Set + Map | 8.94 | 9.93 | 7.61 |
| Single Map | 9.00 | 4.81 | 2.60 |

These isolated phases are not additive estimates of the public-chain times.
They indicate cost primarily in full scan and lookup/result emission rather
than a universal faster setup.

## CPU and memory

Separate inspector CPU + heap sampling profiles run 150 repetitions of
the 16,384-row lazy noisy case, after 15 warmups. Sampling interval 32 KiB,
including objects collected by major and minor GC. Sampled allocation
estimates are not exact allocation counts, retained heap, or peak RSS.

| Build / profile | `pickEntries` self ms | Sampled allocation bytes |
| --- | ---: | ---: |
| Wide baseline | 383.17 | 1,370,517,000 |
| Wide first candidate (extra tuple) | 255.42 | 1,654,986,024 |
| Wide refined | 250.50 | 1,238,705,232 |
| Wide baseline repeat | 374.25 | 1,349,626,240 |
| Narrow baseline | 35.92 | 292,202,296 |
| Narrow refined | 36.71 | 286,531,768 |

The first candidate was faster but increased wide sampled allocations.
Forwarding fresh Map iterator tuples removes that extra allocation: the
refined profile estimates 8–10% less allocation than the two wide
baseline profiles and about 2% less than the narrow baseline. Narrow CPU
self-sample time is essentially similar. No claim that all memory metrics
improve: pre-GC batch heap deltas vary with GC timing and the amount of
garbage not yet collected; retained deltas after explicit GC measure
neither transient allocation nor peak live heap. Both are preserved
in the raw evidence. A request consisting mostly of absent keys still
allocates one Map slot per unique requested key; this is not an algorithm
with storage proportional only to matched results.

[`pick-wide-evidence.json`](./pick-wide-evidence.json) records all four raw
timing and heap passes, isolated phase samples, profile summaries and SHA256
digests, and emitted module hashes. The full profiles are produced by the
harness and were retained in `/tmp/queryable-pick75-*` on the measurement
host. The retained public implementation is the `refined` variant.

The independent unit regression checks wide live requests against a native
Map oracle including repeated requests, absent/special keys, undefined,
opaque Symbols, mutation between consumptions, and reentrant consumption.
Existing tests retain full-source buffering, late thrown-value identity,
empty and missing requests, duplicate source-key policies and eager/lazy
ordering. No correctness gate asserts performance.
