# Key-preserving object comparison (#106)

The earlier [#73/#80 comparison](./comparison-final-results.md) used
prepared arrays for Remeda/Lodash's array pipelines. This comparison starts
from the same own-enumerable keyed record and uses their actual object
operators: `mapValues(pickBy(record, predicate), mapper)`.

## Method

Source `3f119e40e09e83d33158e73665bc5b1d38b1d4e7`, Queryable manifest
0.1.3, Remeda 2.51.0, Lodash 4.18.1, Node 24.22.1, pnpm 12.25.1,
Darwin arm64 Apple M4 Pro. Build and measure:

```sh
pnpm build
node --expose-gc bench/object-compare.mjs bench/object-compare-evidence.json
```

Six implementations, 100 and 10,000 rows, cheap and 32-round integer
mixing (costly) projection, full/first-five, ordinary object/ordered
entries, prepared/end-to-end: 32 workload groups and 192 cases per pass.
Reverse the entire order in the second pass. Each case uses a fresh
sequential process, four warmup batches, seven timing samples and
seven separate retained-output post-GC heap samples (100 operations
per small batch, five per large batch). Raw timing and memory samples,
callback counts/order hashes, edge probes, build/lock/harness hashes and
versions are in [object-compare-evidence.json](./object-compare-evidence.json).
All 384 ordinary cases pass independent output and key-order checks;
the two runs of every case have identical callback trace hashes.

- All engines receive the same source record. Prepared Queryable
  excludes `createQueryable`'s shallow copy, while end-to-end includes
  it. Other engines receive the raw record in both boundaries;
  **Object.entries conversion is included** in the native entries and
  object library paths, not precomputed.
- Native loop uses own-key `for-in` and a key-safe output writer.
  Native entries uses `Object.entries().filter().map()` then
  `Object.fromEntries` if needed. Remeda/Lodash use `pickBy` and
  `mapValues`, then take the first five ordered entries for the prefix
  case. Queryable uses WHERE/MAP, optional LIMIT, and ENTRIES or TO_OBJECT.
- Native loop and Queryable lazy interleave callbacks and stop after five
  outputs; native entries, Remeda/Lodash object and Queryable eager
  filter then map all matches before extracting the prefix.
  These different callback orders are equivalent only for the pure
  workload's output, not for side effects, live mutation or exceptions.

## Results

Median microseconds per query, pass 1 / pass 2, 10,000 ordinary string
keys. These are local batch observations, not latency percentiles.

| Workload | Native loop | Native entries | Remeda object | Lodash object | Queryable eager | Queryable lazy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cheap full object, prepared | 928.6 / 932.7 | 2231.2 / 2266.5 | 2513.9 / 2373.7 | 1626.3 / 1664.6 | 2885.6 / 2824.4 | 1854.5 / 1853.1 |
| Cheap prefix object, prepared | 401.0 / 464.7 | 1429.2 / 1500.0 | 3015.6 / 3034.8 | 2240.7 / 2200.1 | 1882.4 / 1847.9 | 517.5 / 500.3 |
| Cheap full object, end-to-end | 956.0 / 933.8 | 2267.7 / 2090.5 | 2420.7 / 2430.2 | 1642.4 / 1623.0 | 4215.9 / 3972.6 | 3387.4 / 3182.4 |
| Cheap prefix object, end-to-end | 500.2 / 476.0 | 1523.7 / 1505.7 | 3057.2 / 2932.8 | 2313.4 / 2343.5 | 3352.6 / 3235.7 | 1765.6 / 1796.6 |
| Costly full object, prepared | 979.1 / 964.0 | 2190.7 / 2327.9 | 2439.2 / 2462.2 | 1697.2 / 1695.7 | 2760.7 / 2888.4 | 1918.9 / 1925.3 |
| Costly prefix object, prepared | 493.9 / 484.8 | 1590.8 / 1568.3 | 3105.7 / 3171.9 | 2435.7 / 2372.3 | 1926.3 / 1950.1 | 520.7 / 497.2 |
| Cheap full entries, prepared | 819.8 / 782.3 | 1461.2 / 1629.3 | 2878.6 / 2987.0 | 2248.2 / 2298.7 | 2189.2 / 2059.8 | 1278.4 / 1267.5 |
| Cheap prefix entries, prepared | 443.1 / 493.5 | 1504.2 / 1492.5 | 2974.4 / 3029.9 | 2354.9 / 2321.9 | 1907.0 / 1901.6 | 518.1 / 473.0 |

For the 10k prefix case, native loop and Queryable lazy execute
10 predicates / 5 mappers; the four stage-wise paths execute
10,000 predicates / 5,000 mappers. Full cases execute the same counts
but different order. Actual installed Remeda `dist/pickBy.js` and
`dist/mapValues.js` each loop over `Object.entries`, build a separate
object, and do not use its array `pipe` lazy evaluators.

On the measured object workload, Queryable lazy is faster than Remeda
object operators for prepared full and prefix results, and for
end-to-end prefix results. The full end-to-end object comparison is
slower, as Queryable also copies the source. The native loop remains
a strong baseline. Queryable's 10k prepared prefix is close to native
loop despite the large earlier gap with Remeda's prepared array path:
key enumeration and the cost boundary, not only the query engine,
matter. Do not compare these object times directly to the earlier
prepared array results or infer a general product ranking.

Selected retained heap medians, **bytes per retained result**, 10k
cheap prepared entries:

| Workload | Native loop | Native entries | Remeda | Lodash | Queryable eager | Queryable lazy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Full | 373397 / 373371 | 360035 / 360035 | 360035 / 360035 | 360040 / 360035 | 373222 / 373222 | 376390 / 376352 |
| Prefix | 504 / 504 | 400 / 400 | 400 / 400 | 395 / 395 | 350 / 390 | 504 / 504 |

These are after explicit GC with output alive; intermediate
containers may be collected. Small/negative deltas and variability
are retained in the evidence, not interpreted as total allocation,
peak memory or exact allocator counts.

## Different semantic contracts (untimed edge probes)

The input has integer-like keys `2`, `10`, own `__proto__`,
`constructor`, `toString`, a stored undefined, and `repeat` written
twice during object creation. Objects have unique own keys; the last
write wins at construction, and no duplicate-key sequence policy
is being compared.

| Implementation | Exact ordered key/value oracle | Mutation during filter (`delete b; add d` on visiting `a`) |
| --- | --- | --- |
| Native loop | Pass | visits a,c |
| Native entries | Pass | visits a,b,c |
| Remeda object | Differs: own `__proto__` not retained | visits a,b,c |
| Lodash object | Differs: own `constructor` not retained | visits a,b,c (deleted key's later read differs) |
| Queryable eager | Pass | visits a,c |
| Queryable lazy | Pass | visits a,c |

The differences are specific to these installed APIs and input; the
ordinary timing matrix excludes the differing special-key case.
The mutation probe modifies each engine's active source (the copied
query record for Queryable, original record for others), not the
same ownership model. It is descriptive, not a performance sample.
The edge report explicitly denotes stored undefined; ordinary JSON
serialization can turn nested undefined in the mutation result into
null. This is not a claim that the libraries returned null.

## Next investigation

- #107: isolate key enumeration versus callback/tuple work. The native
  loop's 10k prefix timing remains hundreds of microseconds even with
  only ten predicates; blind caching would change live behavior.
- #108/#109: array-backed and internally unique sources may avoid
  conversion/validation cost, but an arbitrary external factory must
  retain normal checks and cleanup.
- #110: profile residual iterator and terminal consumption overhead.
  Existing #74/#76 changes remain the baseline.

No runtime code or public API is changed by this comparison. Timing
and heap results are not correctness gates.
