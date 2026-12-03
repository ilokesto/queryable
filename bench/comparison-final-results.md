# Final roadmap comparison rerun (#80)

This repeats the complete [#73 methodology](./comparison-results.md)
after #74–#78 and the receiver-first API changes. It does not pool the
historical measurement with the final one or claim causal speedups
between revisions.

- Source: `a71130d5b9f198992ef38afe06d4d0bfc739cb42`; no runtime
  source modifications, package manifest still 0.1.3.
- December 3, 2026, Node 24.22.1, pnpm 12.25.1, V8
  13.6.233.17-node.58, Remeda 2.51.0, Lodash 4.18.1; Apple M4 Pro
  Darwin arm64, 24 GiB RAM.
- `pnpm build && node --expose-gc bench/compare.mjs --output bench/comparison-final-results.json`
- 36 workload groups, 200 cases per pass, two reverse-order passes,
  2,800 raw timing and 2,800 retained-heap samples. All 400 case
  output probes validated; matching result counts and callback trace
  hashes across the repeated passes. Approximately 61 seconds total.

Raw data and source hashes: [comparison-final-results.json](./comparison-final-results.json).
Same inputs, conversion boundaries, pure callbacks and native/Remeda/
Lodash algorithms as the #73 comparison. Each case has a fresh sequential
process, four warmup batches, seven timed batches, and seven separate
retained-output heap samples. Prepared cases exclude input conversion/
query construction; end-to-end includes it. Both exclude raw data creation.

## Representative medians (μs per query, pass 1 / pass 2)

| 10,000 rows / workload / boundary | Native array | Native loop | Remeda | Lodash | Queryable lazy | Queryable eager |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Record short prefix, prepared | 115.0 / 110.2 | 478.5 / 425.3 | 9.2 / 5.0 | 12.0 / 10.0 | 503.2 / 397.5 | 1,886.9 / 1,886.9 |
| Record short prefix, end-to-end | 1,208.4 / 1,171.3 | 470.8 / 380.3 | 1,172.0 / 1,133.1 | 1,134.1 / 1,044.1 | 1,657.1 / 1,688.5 | 3,339.6 / 3,360.8 |
| Record long full, prepared | 231.6 / 232.5 | 816.6 / 853.6 | 572.0 / 554.4 | 210.5 / 196.0 | 1,294.3 / 1,231.2 | 3,801.4 / 3,798.8 |
| Array short prefix, prepared | 110.3 / 110.0 | 0.9 / 1.2 | 5.4 / 6.6 | 10.3 / 10.5 | 7.6 / 10.7 | n/a |
| Array long full, prepared | 222.0 / 218.7 | 121.7 / 120.4 | 541.3 / 525.4 | 204.9 / 200.3 | 1,902.0 / 2,116.7 | n/a |
| Record keyed short full, prepared | 157.3 / 160.1 | 775.4 / 819.7 | 361.4 / 347.7 | 139.6 / 141.8 | 1,214.5 / 1,268.5 | 2,070.6 / 2,319.0 |

In 16 of 20 record groups that include both Queryable modes, lazy's
median is lower in both passes. Neither Queryable mode has the fastest
median among all measured competitors in any group/pass. These are
descriptive counts from a small matrix, not universal rankings.

Record short-prefix lazy invokes 10 predicates and five mappers versus
10,000 and 5,000 for eager. The native loop and lazy callback trace hashes
match, as do native array and eager within their own stage-wise cohort.
Prepared competing array inputs have excluded normalization while record
enumeration remains inside the native loop and Queryable consumption.
Cross-cohort comparison is output-only for pure callbacks; changing
evaluation order can change side effects, thrown errors and live-data
behavior. Full array and keyed record workloads here favor other
implementations on time. Native arrays and loops are sensible defaults
when no keyed query contract is needed.

No result proves a universal speed or memory advantage. These are
batch means/medians on one host, not latency percentiles or confidence
intervals. Retained output heap deltas cannot establish transient
allocation or peak memory. New targeted comparisons for the
[fusion](./fusion-short-results.md), [PICK](./pick-wide-results.md),
[execution](./execution-cost-results.md), [type cost](./type-cost/RESULTS.md)
and [bundling](./consumer-bundle-results.md) changes isolate particular
mechanisms and have their own workloads, boundary conditions and
trade-offs; do not compare their absolute times to this table.
