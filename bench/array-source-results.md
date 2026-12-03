# Explicit array-backed ordinal sequence experiment (#108)

**Design-only result.** The private prototype is substantially faster than
the generic factory in the full array workload, but is a new source
contract, not a transparent replacement for an arbitrary factory.
No public API, root export, package manifest or runtime change is applied.

Baseline `78b021ff66f00bc70bb88824a5eef43358383b85`, Node 24.22.1,
pnpm 12.25.1, TypeScript 6.0.3, Remeda 2.51.0, Apple M4 Pro Darwin arm64.

## Candidate contract

The only experimental change is
[array-source-prototype.patch](./array-source-prototype.patch). It creates
an ordinary lazy `Sequence` from a repeatable indexed generator:

```ts
function* ordinalArrayEntries<T>(values: readonly T[]): Generator<Entry<T | undefined>> {
  for (let index = 0; index < values.length; index++) {
    yield [String(index), values[index]];
  }
}
```

The private experiment `createArraySequencePrototype` checks
`Array.isArray(values)` and returns this source through the existing
`defer`/`Sequence`. Unique decimal ordinal keys follow from monotonically
increasing index for ordinary arrays. No Set of seen keys or external
tuple normalization is needed for those generated keys and fresh tuples.
It does not bypass validation of any existing public factory.

The proposed semantics are *live indexed source*, not snapshot:
read length each iteration, read the property at the index on demand,
begin a new generator on each consumption, no caching. Ordinary holes
produce undefined (an inherited property is read by normal indexed Get).
The ordinal key is the original index, not the position after filtering.
An overridden `entries` or iterator is intentionally not invoked.
A general factory can yield arbitrary/duplicate keys and can manage
external resources; the prototype is not a substitute for that policy.

The experimental signature is `readonly T[] -> QuerySequence<T | undefined>`.
Even an apparently dense `number[]` may contain holes later. The callback
must narrow undefined where necessary; readonly tuples preserve literal
value unions with undefined. A dense optimization cannot safely assume
the type excludes holes merely because one observation found none.
For a production API, explicitly settle proxy-array length behavior
(Array.isArray also accepts wrappers), inherited indexed properties,
and nonstandard/custom iterator differences. An ordinary array length
is bounded; a proxy can lie about length, so the experiment does not
establish its uniqueness/termination invariant for all proxy inputs.
Do not add a trusted-input flag to the existing factory.

## Reproduction

In a disposable checkout of the baseline, copy the `array-source*`
bench files from this investigation, apply the patch, build, and run:

```sh
git apply --unidiff-zero bench/array-source-prototype.patch
pnpm build
node --expose-gc bench/array-source.mjs dist /tmp/array-source.json
node bench/array-source-contracts.mjs dist
for f in array-source-types array-source-factory-types; do
  pnpm exec tsc --ignoreConfig --noEmit --strict --noUncheckedIndexedAccess \
    --exactOptionalPropertyTypes --verbatimModuleSyntax --target es2022 \
    --module nodenext --moduleResolution nodenext --types node \
    --extendedDiagnostics "bench/$f.ts"
done
pnpm exec tsc --ignoreConfig --noEmit --strict --noUncheckedIndexedAccess \
  --exactOptionalPropertyTypes --verbatimModuleSyntax --target es2022 \
  --module nodenext --moduleResolution nodenext --types node \
  bench/array-source-types-invalid.ts  # expected exit 2
```

The source patch is not part of the shipped implementation. The final main
build has no `createArraySequencePrototype` export, including internally.
The benchmark reuses baseline constructors in the experimental build
(their bodies are unchanged) to compare against the same shared class.

## Results

Two reverse-order passes over 120 cases each: 128/8,192 rows,
dense/sparse (every fourth index starting at index 1 deleted),
five implementations, six workloads. Warmup batch then five measured
batches with `max(12, ceil(100000/size))` runs. Construction and prepared
first pull are measured separately from prepared/full end-to-end
filter/map with original key-aware projection and optional first-five.
Input creation is outside timing. Native index loop and prototype
use indexed Get; the generic factory uses array.entries and string
keys, including normal holes. Remeda pairs are normalized explicitly
and use lazy filter/map/take; materialized source is a record from
ordinal pairs, stable SORT and LAZY view. Prepared Remeda excludes
pair normalization; materialized excludes initial record copy/sort.
Construction and end-to-end costs are therefore essential context.
All 240 cases validate exact outputs; timed filter/map workloads also
verify callback order and per-entry key trace against an independent oracle.

8,192 dense rows, median μs per operation, pass 1 / pass 2:

| Workload | Native indexed | Remeda pairs | Factory | Materialized | Prototype |
| --- | ---: | ---: | ---: | ---: | ---: |
| Construct | 0.04 / 0.05 | 253.55 / 249.35 | 0.45 / 0.23 | 1265.13 / 1232.63 | 0.26 / 0.29 |
| First pull | 0.14 / 0.15 | 0.07 / 0.14 | 1.06 / 0.90 | 2.05 / 1.12 | 0.74 / 0.80 |
| Prepared prefix | 0.60 / 0.36 | 3.87 / 3.29 | 5.63 / 4.30 | 3.74 / 3.38 | 3.75 / 4.05 |
| Prepared full | 98.89 / 102.68 | 276.02 / 257.81 | 1453.36 / 1382.74 | 250.79 / 226.79 | 360.77 / 340.54 |
| End-to-end prefix | 0.36 / 0.38 | 255.79 / 250.71 | 6.07 / 5.54 | 1286.26 / 1260.90 | 3.57 / 4.68 |
| End-to-end full | 102.71 / 100.95 | 598.68 / 478.04 | 1402.00 / 1432.53 | 1502.17 / 1498.49 | 341.18 / 353.99 |

8,192 sparse rows, same boundary and units:

| Workload | Native indexed | Remeda pairs | Factory | Materialized | Prototype |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prepared prefix | 0.69 / 0.37 | 3.66 / 2.81 | 4.54 / 4.58 | 2.62 / 2.61 | 3.33 / 3.11 |
| Prepared full | 113.49 / 112.65 | 301.85 / 299.19 | 1501.04 / 1490.48 | 290.42 / 299.49 | 425.55 / 444.27 |
| End-to-end prefix | 0.38 / 0.24 | 280.71 / 269.85 | 5.66 / 5.50 | 1324.06 / 1317.19 | 2.45 / 2.62 |
| End-to-end full | 115.88 / 112.76 | 541.41 / 540.84 | 1479.95 / 1488.06 | 1653.15 / 1638.78 | 434.16 / 431.95 |

The prototype reduces prepared dense full time by about 75% relative
to the same generic factory, and sparse full by about 70–72%.
It competes with prepared paired Remeda in prefix, though not
consistently faster. End-to-end comparison includes pair conversion.
Native indexed loops remain substantially faster; materialized
prepared sequence full consumption avoids key/tuple generation
at consumption but has large initial snapshot/sort cost and different
mutation semantics. Tiny construction and first-pull samples are
particularly sensitive to JIT/scheduling; no universal ranking.

## Allocation, bundle, and type costs

Separate inspector profiles: 8,192 dense rows × 150 full operations,
after 16 warmups, 32 KiB sampling, including collected objects:

| Variant | Sampled allocation bytes |
| --- | ---: |
| Generic factory | 646,687,304 |
| Materialized prepared | 166,133,632 |
| Indexed prototype | 246,858,200 |

The prototype estimates ~62% less allocation than factory.
Baseline `checkedEntries`, `managedEntries`, and `validatedEntries`
are prominent; the prototype instead pays ordinal entry generation,
fusion and terminal output. This is sampled allocation, not total exact
allocation, retained heap or peak memory. All pre/post-GC batch snapshots
are retained in the raw evidence.

Actual temporary emitted bundle with constructor, MAP and VALUES,
esbuild 0.28.2/browser ES2023 ESM: factory 19,289 / 6,267 gzip bytes;
prototype 19,406 / 6,311. Both execute their oracle; +117 minified/+44
gzip bytes is a small trade-off, not a provider-free adapter number.
The private experiment is not an installable package export.

One strict TypeScript compile of each equivalent usage fixture
against the experimental declarations (including default/Node libs):
factory wrapper 102,804 vs prototype 99,791 instantiations; 0.58 s
check in both. The wrapper declares its own generic implementation,
so this is not a broad compiler-cost comparison. Both infer the
expected hole-aware union, key string and narrowed map result.
The invalid fixture rejects non-array (TS2353 line 4) and unchecked
possibly undefined callback (TS18048 line 5), with no suppression.

The contract probe validates fresh repeat/reentrant and interleaved
cursors, sparse mutation and live append, late getter exception identity
and prefix short-circuit, opaque value identity, fresh mutable public
tuples, unchanged external iterator cleanup, and current factory
duplicate rejection for a caller-overridden entries method. The
prototype expressly differs from that custom method's semantics.

Raw data, type logs, contract/trace results, profile summaries and
module/profile hashes: [array-source-evidence.json](./array-source-evidence.json).
No public change is proposed without explicit approval; the evidence
is a reason to consider an opt-in ordinal array API, not a reason
to silently replace the existing generic factory. The final regression
protects external array-backed factory holes, live changes and duplicates.
