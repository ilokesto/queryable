# Node 24 cross-library comparison (#73)

Measurement on December 3, 2026. This is a baseline, not a claim that one
library is universally faster and not a runtime optimization.

## Reproduction and evidence

- Node 24.22.1 (V8 13.6.233.17-node.58), pnpm 12.25.1 (current package pin,
  superseding the issue's October pnpm 10.17.1 pin).
- Queryable 0.1.3, Remeda 2.51.0, Lodash 4.18.1; both comparison packages are
  development-only. Native operations use the same Node runtime.
- macOS Darwin 27.2.0 arm64, Apple M4 Pro (12 logical CPUs, 24 GiB RAM).
- Runtime source: `ca333d5222e1672ab1e78b5c11b5595f05f24252`, no modifications
  under `src/`; the report records hashes of the new benchmark, workload file,
  compiled entry and lockfile to identify the uncommitted measurement inputs.
- `pnpm install --frozen-lockfile`, `pnpm build`, then
  `node --expose-gc bench/compare.mjs --output bench/comparison-results.json`.
- The full run finished in approximately 70 seconds. There are 36 workload
  groups, 200 cases per pass, two independent reverse-order passes, and
  2,800 raw timing plus 2,800 retained-heap samples. All 400 case probes passed,
  with matching result counts and callback trace hashes for each repeated case.
  Each case uses a fresh, sequential Node child; no other benchmark or test job
  was running concurrently in this workspace. OS/background activity was not
  isolated and the machine was not frequency-locked.

[Raw JSON](./comparison-results.json) contains the full matrix, both passes'
samples, medians, min/max and population standard deviation, callback counts,
trace hashes and prefixes, hardware, source hashes, options, and boundaries.
[Benchmark README](./README.md#fair-cross-library-comparison-73) defines the
workloads and conversion costs. The Remeda package README documents lazy
`pipe`; the Lodash 4.18.1 package's `lodash.js` wrapper documentation describes
unary array-iteratee shortcut fusion. Those are the paths used, not artificial
eager implementations of the competing libraries.

## Representative measurements

All figures are microseconds per query, median of seven timed batches in
pass 1 / pass 2. Values are rounded to one decimal. Read horizontally only
within the same workload and boundary; see the callback semantics below.

| Input / workload / boundary | Native array | Native loop | Remeda | Lodash | Queryable lazy | Queryable eager |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 record, short prefix, prepared | 1.3 / 1.5 | 0.4 / 0.2 | 1.6 / 1.8 | 1.8 / 2.3 | 3.4 / 3.9 | 8.3 / 10.1 |
| 10k record, short prefix, prepared | 111.4 / 112.7 | 443.9 / 523.9 | 6.4 / 5.1 | 8.0 / 9.2 | 464.3 / 572.4 | 1,874.1 / 2,062.3 |
| 10k record, short prefix, end-to-end | 1,273.3 / 1,544.3 | 424.8 / 474.1 | 1,163.9 / 1,182.6 | 1,098.0 / 1,252.0 | 1,809.2 / 1,990.9 | 3,387.7 / 4,152.7 |
| 10k record, long full, prepared | 227.2 / 234.7 | 807.3 / 843.9 | 571.5 / 661.9 | 206.6 / 213.2 | 1,280.1 / 1,377.9 | 3,880.7 / 4,437.2 |
| 10k record, long full, end-to-end | 1,383.1 / 1,366.5 | 795.1 / 881.1 | 1,702.3 / 1,928.5 | 1,346.8 / 1,461.0 | 2,567.4 / 2,908.2 | 5,392.4 / 5,438.1 |
| 10k array, short prefix, prepared | 112.0 / 109.9 | 1.2 / 1.9 | 4.8 / 7.1 | 8.7 / 12.6 | 11.7 / 14.5 | n/a |
| 10k array, long prefix, prepared | 225.8 / 226.1 | 1.9 / 2.3 | 6.6 / 11.9 | 9.3 / 13.8 | 17.5 / 18.4 | n/a |
| 10k array, long full, prepared | 226.7 / 228.2 | 121.1 / 122.2 | 515.9 / 537.8 | 191.8 / 207.0 | 1,932.0 / 2,014.0 | n/a |
| 10k record entries, short full, prepared | 144.4 / 157.3 | 733.4 / 769.0 | 346.0 / 348.8 | 132.5 / 147.4 | 1,153.1 / 1,201.7 | 2,221.9 / 2,192.8 |
| 10k record entries, short full, end-to-end | 1,443.5 / 1,452.1 | 843.5 / 829.1 | 1,759.7 / 1,738.0 | 1,394.8 / 1,472.9 | 2,519.9 / 2,450.0 | 3,685.9 / 3,620.9 |

The smallest measurements are sensitive to JIT, GC and timer/batch overhead.
For example, short prepared 100-row Lodash prefix has standard deviation
0.43 / 3.36 μs despite medians 1.79 / 2.27 μs; the 10k end-to-end native
array prefix has standard deviation 47.23 / 1,132.24 μs. A small difference
between medians is not evidence of a durable advantage. These samples
describe batch means, not per-call latency percentiles or confidence intervals.

## Invocation semantics and interpretation

| Workload | Stage-wise callbacks | Per-entry callbacks |
| --- | --- | --- |
| 10k short full (filter/map) | 10,000 / 5,000 | 10,000 / 5,000 |
| 10k short prefix | 10,000 / 5,000 | 10 / 5 |
| 10k long full (six stages) | 10,000 / 5,000 / 5,000 / 3,333 / 3,333 / 2,666 | Same counts, different order |
| 10k long prefix | Same as long full | 26 / 11 / 11 / 7 / 7 / 5 |

Native array and Queryable eager are stage-wise. The native loop, Remeda and
Queryable lazy interleave callbacks per entry; Lodash exhibits stage-wise full
consumption and per-entry prefix consumption in these cases. Counts alone do
not establish equivalent execution: the trace hashes distinguish these
cohorts. Comparisons across cohorts are output-only comparisons for pure
callbacks. Full-consumption side effects, exceptions and changes to a live
source may differ, and cannot be inferred from these timings.

- **Queryable's lazy mode has a real advantage over its eager mode for this
  workload:** its median was lower in both passes in 19 of the 20 record
  groups with both modes. For short prefix, it evaluates only 10 predicates
  and 5 mappings, not all rows. That does not imply that constructing a lazy
  record is cheap.
- **Record enumeration remains significant even for an early prefix.**
  Prepared 10k-record native loop and Queryable lazy need approximately
  444–524 and 464–572 μs despite only 10 predicate calls. The input array
  paths of the competing libraries were already normalized in that track.
  End-to-end, their `Object.values` cost is included; Queryable additionally
  shallow-copies the record. These are materially different ownership and
  conversion costs, not interchangeable timing baselines.
- **Dense arrays are not a Queryable speed advantage here.** The keyed factory
  must construct explicit keys and enforce duplicate-key policy. In the
  10k long-full case, the native loop and Remeda have the same callback
  trace as Queryable lazy and are faster in both passes. Do not describe
  Queryable as a drop-in native array optimization.
- **Keys are an API/semantic capability, not a demonstrated timing win.**
  The explicit entry workload compares original-key-aware callbacks and
  ordered key/value results. Native array, Remeda and Lodash normalize to
  pairs; Queryable exposes the original key as a callback argument; native
  loop avoids pair conversion until output. Queryable is slower in the
  measured entry workloads despite matching results and cohort traces.
- In the 36 workload groups, neither Queryable path had the fastest median
  in either pass (including comparisons across callback cohorts). The native
  loop was fastest in 23 / 25 groups, native array 7 / 6, Lodash 5 / 3 and
  Remeda 1 / 2. These counts summarize only this matrix and are not a
  statistical ranking or recommendation for every application.

## Retained memory

Separate post-GC measurement, median bytes per retained result per query
(pass 1 / pass 2). This is neither total allocation nor peak memory.

| 10k prepared workload | Native array | Native loop | Remeda | Lodash | Queryable lazy | Queryable eager |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Record short prefix | 88 / 88 | 184 / 184 | 190 / 184 | 184 / 184 | 232 / 245 | 27 / 27 |
| Record long full | 21,363 / 21,376 | 23,600 / 23,600 | 23,634 / 23,634 | 21,363 / 21,422 | 27,952 / 27,952 | 27,243 / 26,363 |
| Record entries short full | 360,035 / 360,035 | 373,376 / 373,376 | 373,622 / 373,622 | 360,040 / 360,040 | 381,114 / 381,114 | 379,398 / 379,398 |

The prepared source exists before the baseline sample. Output array capacity,
JIT bookkeeping, allocator layout and survivor references affect the deltas.
Small/negative deltas are retained in the raw report, not clamped or treated
as allocation savings. In particular the small eager-prefix delta is not
proof that an eager pipeline allocates less transient memory. The full entry
output itself retains thousands of tuples, dominating this measurement.

## Next work and limits

- #74: isolate chain construction/fusion preparation from source enumeration,
  particularly 0/1/2 stages. This comparison measures chain and consumption
  together and does **not** reproduce the reported historical fusion regression
  in a controlled before/after implementation comparison.
- #75: extend the existing sequence PICK mechanism benchmark with request
  ratios and equivalent ordered-entry results; PICK is not included here.
- #76: investigate record enumeration/copy, sequence duplicate-key checks and
  temporary tuple/callback costs with CPU and allocation profiling. They are
  plausible contributors, not proven causes from retained-memory deltas.
- #80: position Queryable primarily around its keyed query model, repeatable
  lazy views and explicit semantics. Use the lazy path for demand-limited
  workloads when appropriate, not a blanket claim of better speed.

The benchmark uses dense numeric data, pure cheap callbacks, non-integer keys,
fixed selectivity and a single machine/run session. It does not exercise
mutating records, arbitrary key distributions, expensive callbacks, joins,
streaming, async work, browsers or retained query-wrapper memory. No timing or
heap threshold is a correctness test. No runtime implementation was changed.
