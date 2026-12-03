# Internal source validation boundaries (#109)

**Decision: retain collision and ownership checks.** The current
structurally unique internal paths are already direct; there is no
demonstrably equivalent validation-elision candidate among the remaining
public callback/factory boundaries. ZIP is a tempting but unproved
exception, discussed below.

Baseline `4be4f53c62eec221a5ac3b802355336329bcce58`, Node 24.22.1,
Apple M4 Pro, Darwin arm64. #76 eliminated a second per-entry copy
after validation, not the first copy. That first snapshot is necessary
for user-owned or reused mutable tuples.

## Call-site audit

| Path | Output key provenance | Current boundary |
| --- | --- | --- |
| recordEntries → lazy Sequence; SORT/SORT_BY, filter/map, rank/prefix operations | Original source keys or subset; fresh record tuples / owned ordered snapshot | Direct Sequence/defer, no checkedEntries |
| GROUP_BY, window/buffer operations | Partition or generated keys within independent buffers | Direct Sequence with existing copy boundaries |
| createQuerySequence and COMBINE | Arbitrary caller factory | managedEntries → checkedEntries |
| CONCAT | Concatenated source keys can overlap | COMBINE; collision policy mandatory |
| FLAT_MAP, INNER_JOIN, LEFT_JOIN | Callback-defined keys and tuples | COMBINE/createQuerySequence; both validation and snapshot needed |
| UNION | Identity uniqueness differs from output key uniqueness | COMBINE/createQuerySequence |
| BFS/DFS | Caller key selector; visit identity does not establish output-key uniqueness | createQuerySequence |
| ZIP | Retains the receiver's original key, constructs fresh value array/tuple | COMBINE; see below |
| Async factory and fallback | Arbitrary async factory or fallback callback | Separate async checkedEntries; not a structurally unique source |

`Sequence.next` materializes eager sources and preserves repeatable lazy
sources without another general validation pass. The `validatedEntries`
generator inspects the external tuple's array/length/string key and
copies the key/value. `checkedEntries` uses a Set for error/first and a
Map for last, preserving first insertion order. `managedEntries` closes
an acquired external iterator even if its `next()` throws; plain
`for-of` is not an equivalent replacement for that exception path.
No additional public flag or trust marker is warranted.

ZIP is the one existing checked operation whose normal input contract
suggests uniqueness from a single source. However `zip` reaches the
receiver's runtime `ITERATE` dispatch, not an unforgeable source brand
or private owned-storage invariant; a reflected own dispatch override
on a real Sequence can introduce duplicate left keys. The current
COMBINE check rejects those. The executable probe demonstrates that
the stronger claim “all ZIP sources are structurally unique at runtime”
does not follow from existing code. This is an experimental
implementation-boundary observation, not a new public reflective
extension API. Do not weaken the existing ZIP boundary just because
well-behaved inputs pass. Proving a narrower ownership/brand design
would be separate work.

## Measurement method

```sh
pnpm build
node --expose-gc bench/internal-validation.mjs dist /tmp/validation.json
```

Real built modules, same independently prepared unique string-key
pair inputs, even filter plus incrementing map, entries output and
optional five-result prefix. Direct native loop, managed and checked
private-module control loops, public generic factory policies,
materialized SORT→LAZY, live record, CONCAT with no extra source,
identity FLAT_MAP, and ZIP with zero extra sources (unwrap the
one-element row). These last operations intentionally preserve the
same output while exercising their actual general public contracts.
Do not interpret the native or already materialized controls as drop-in
replacements: neither is an arbitrary factory with collision policy.
Preparation is excluded; #108 separately measures construction.

First run: 80 cases in two reverse-order passes (128/8,192 rows,
10 paths, prefix/full), then repeated with ZIP (88 cases). Each case
warms one batch, measures five batches of
`max(12, ceil(100000 / size))` operations, checks output outside timing,
and runs GC before/after each batch. No speed assertion.

Second run with ZIP, median μs per operation at 8,192 rows,
pass 1 / pass 2:

| Source | Prefix | Full |
| --- | ---: | ---: |
| Native | 0.87 / 0.75 | 149.93 / 115.43 |
| managed only | 1.04 / 1.22 | 253.45 / 217.50 |
| managed + checked | 2.80 / 2.22 | 1165.16 / 961.96 |
| factory error | 2.79 / 2.30 | 1551.64 / 1145.39 |
| factory first | 4.28 / 2.62 | 1276.95 / 1130.70 |
| factory last | 661.68 / 649.94 | 1007.36 / 940.22 |
| materialized Sequence | 1.32 / 1.35 | 231.41 / 214.91 |
| live record | 484.14 / 424.86 | 1225.28 / 903.78 |
| CONCAT | 3.81 / 3.43 | 1910.44 / 1851.94 |
| identity FLAT_MAP | 4.78 / 6.38 | 2906.39 / 2687.92 |
| ZIP | 6.19 / 5.26 | 1874.91 / 2068.99 |

The initial run observed the same full ordering for direct materialized
vs checked factory (258.19/202.83 vs 1143.42/1108.03 μs), with smaller
native controls and noisy prefix measurements. Last buffers before
emitting even a single result, as required. These timings include
different source acquisition/normalization layers; subtracting
control medians is not an exact attribution of one generator's cost.

## Repeated allocation and CPU profiles

Both runs include separate inspector profiles of full 8,192-row
workloads, 100 operations after 16 warmups, two opposing passes,
32 KiB heap sampling including objects collected by GC. The second
run reports the following sampled allocations (decimal MB):

| Source | Pass 1 | Pass 2 |
| --- | ---: | ---: |
| Native | 140.7 | 142.6 |
| managed only | 175.8 | 175.0 |
| managed + checked | 329.0 | 320.0 |
| factory error | 295.9 | 295.7 |
| factory first | 295.5 | 292.4 |
| factory last | 353.5 | 364.4 |
| materialized Sequence | 111.8 | 112.3 |
| live record | 178.8 | 179.6 |
| CONCAT | 414.5 | 411.2 |
| identity FLAT_MAP | 932.6 | 932.2 |
| ZIP | 619.8 | 620.9 |

The first run's direct sequence (112.0/113.8 MB) vs factory error
(296.2/295.9 MB) gives similar estimates; native/standalone loop
allocations varied between runs. In the initial factory error
profiles `checkedEntries` CPU self time was 51.6/53.2 ms;
`managedEntries` was 20.8/15.8 ms. FLAT_MAP had prominent
managed/checked/flatMapEntries frames. The direct materialized path
instead spends its time in fusion, terminal collection and existing
entry iteration. Full CPU self frames and sampled allocation frames
are in the evidence with profile hashes.

These samples are estimates of allocated bytes across all profiled
operations, including transient objects, **not exact total allocation,
peak heap/RSS or retained size**. Pre-GC and post-GC heapUsed deltas
are recorded for the timed batches; they are endpoint observations,
not sampled peaks or a retained-output measurement. The harness does
not claim to have measured exact total or peak/retained allocation.

## Correctness and decision

The probe executes first/error/last across overlapping individually
valid CONCAT sources (including stored undefined), malformed and
duplicate FLAT_MAP callback output, original thrown-value precedence
over throwing cleanup from both next and downstream callback,
exactly-once iterator closing, and reused source tuple snapshots.
The public ZIP regression additionally confirms one-result prefix
cleanup vs full late duplicate rejection on a repeatable source.
All ordinary measured outputs pass their independent oracle.

There is a substantial cost difference, but the validated operations
still need their existing guarantees. No runtime change is applied;
this is not another copy-elimination of #76 or an unsafe factory
bypass. #108's explicit indexed-array source remains a possible
separately authorized design. #110 will target terminal consumption
without modifying the collision boundary.

`internal-validation-evidence.json` contains both runs, raw batch
timings, endpoint memory observations, contract checks, module hashes,
and repeated CPU/heap summaries and hashes.
