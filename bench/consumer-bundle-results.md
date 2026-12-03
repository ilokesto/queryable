# Actual packed consumer bundle cost (#77)

Baseline: `a6ea097bda631195c90fefd6d8ac66e78c8afb81`.
Candidate: separate public `index.ts` re-exports from the synchronous
prototype implementation in private `sync.ts`; import shape Symbols
directly from the existing leaf. Package exports, dependency count,
version and shared methods are unchanged.

## Mechanism

The baseline root directly initializes the full synchronous record and
sequence prototypes, then also re-exports unrelated async, shape, symbol
and functional bindings. A bundler retaining the root for one of those
bindings retains the prototype initialization and its transitive family
implementations. On this baseline, async-only root usage carries almost
all the 19 KB synchronous engine even though no sync object is created.
This is different from a root import merely appearing in the scanned
input graph.

Moving the same synchronous implementation into a private module and
making root a re-export-only barrel allows existing `sideEffects: false`
module-level pruning to omit the unused synchronous engine. No new
purity annotation, plugin registration, changed constructor surface,
lazy per-method setup, Symbol registry, or package subpath is introduced.
The emitted synchronous implementation body (from `const ITERATE`
onward) is byte-identical to the baseline. All 107 old runtime names are
still exported from root. The root's public types are re-exported from
the same moved declarations, rather than reconstructed.

This is a bundling improvement, not a promise that native ESM root
imports skip evaluation of all re-exported modules. Native ESM consumers
may still prefer the lightweight existing `/operators` or `/symbols`
entry. Shape's direct core-symbol import removes its unnecessary
dependency on the root initialization cycle. The private sync module
cannot be imported through the package export map.

## Reproduction

Node 24.22.1, pnpm 12.25.1, esbuild 0.28.2, Darwin arm64. The harness
copies each independently built distribution into a temporary producer
with the unchanged package manifest, packs it via the repository's
release pack helper and extracts it into a standalone consumer's
`node_modules`. No self-reference resolution or source alias is used.

```sh
node bench/consumer-bundle.mjs /path/to/baseline/dist /tmp/bundle-base.json
node bench/consumer-bundle.mjs /path/to/candidate/dist /tmp/bundle-candidate.json
```

Each of the 17 fixtures runs three fresh esbuild builds, with fixed
browser platform, ES2023 target, ESM, minification, tree shaking and
no legal comments. All three byte counts match in each case. Gzip is
level 9. For every actual consumer, the original measured bundle itself
is executed against its expected result, including async/stream
consumption. The two *adapter-only* cases deliberately omit the query
provider; those are executed in a separately combined provider/adapter
bundle to preserve local Symbol identity.

Fixtures include exact sources, all raw totals, emitted input byte
contributions, complete scanned input/import graphs and package hashes
in [`consumer-bundle-evidence.json`](./consumer-bundle-evidence.json).

## Results (minified / gzip bytes)

| Consumer | Baseline | Candidate |
| --- | ---: | ---: |
| Constructor | 19,060 / 6,183 | 19,060 / 6,184 |
| Symbol chain, root | 19,084 / 6,193 | 19,081 / 6,206 |
| Symbol chain, subpath | 19,084 / 6,191 | 19,081 / 6,204 |
| Factory chain | 19,081 / 6,191 | 19,079 / 6,203 |
| Data-last chain, root | 19,352 / 6,285 | 19,352 / 6,272 |
| Data-last chain, subpath | 19,352 / 6,274 | 19,352 / 6,269 |
| Data-first chain, root | 19,320 / 6,281 | 19,320 / 6,269 |
| Data-first chain, subpath | 19,320 / 6,270 | 19,320 / 6,265 |
| Existing-query adapter, root | 19,064 / 6,174 | 77 / 97 |
| Existing-query adapter, subpath | 77 / 96 | 77 / 96 |
| Async-only chain, root | 25,358 / 7,979 | 6,627 / 2,479 |
| Async-only chain, symbol subpath | 25,358 / 7,978 | 6,627 / 2,479 |
| ReadableStream chain | 7,424 / 2,766 | 7,424 / 2,766 |
| Combined sync/async | 25,389 / 7,987 | 25,383 / 7,970 |
| Shape-only | 20,198 / 6,514 | 1,336 / 625 |
| Two Symbols, root | 19,070 / 6,178 | 101 / 98 |
| Two Symbols, subpath | 101 / 98 | 101 / 98 |

Async-only root users avoid 18,731 minified bytes (~73.9%) or 5,500
gzip bytes (~68.9%); shape-only drops ~93.4% minified / ~90.4% gzip.
The root adapter and symbol-only cases now match or approach the already
small subpath output, but still exclude the cost of providers.
Constructors and actual synchronous chains retain the full engine
by design. Their minor byte differences, including increases of up to
13 gzip bytes, are minifier layout differences rather than a size gain.
Streams already avoid the sync root path and remain unchanged.
Combined synchronous and asynchronous usage also remains essentially
unchanged. This report does not assert compression or runtime speed
guarantees, tarball size, or an incremental application chunk cost.

## Input graph versus emitted code

| Consumer | Scanned package modules (before → after) | Package modules with output (before → after) |
| --- | ---: | ---: |
| Constructor | 22 → 23 | 15 → 15 |
| Root adapter | 22 → 23 | 16 → 2 |
| Root async | 22 → 23 | 19 → 6 |
| Shape | 22 → 23 | 16 → 2 |
| Root two Symbols | 22 → 23 | 15 → 1 |
| Streams | 19 → 19 | 7 → 7 |
| Operator subpath adapter | 2 → 2 | 2 → 2 |

The extra scanned module is the new private synchronous implementation.
The important change is its exclusion from emitted async-only, shape-only,
adapter-only and symbol-only root bundles. The sync-only constructor
still emits all families. Individual operator or family pruning would
require a different restricted-method constructor or plugin registration,
which changes the full-method contract. Such a larger change is not
adopted; the measured barrel is sufficient to remove irrelevant engine
coupling without weakening the existing API.

## Compatibility

The packed consumer gate now verifies actual emitted module membership,
not byte/timing thresholds: root async/shape/Symbol-only bundles exclude
the private sync implementation, and a real sync constructor/subpath
adapter bundle retains it with shared frozen prototype methods. Native
ESM checks still cover root, symbols and operators first; private module
imports are rejected. Existing declaration emission, downstream generic
provider/client and source/consumer type tests pass. No native Symbol
identity guarantee changes. `pnpm check` passed (961 unit, 75 tooling,
typecheck, build and JSDoc).

The prior #78 packed type-cost harness was also run on both distributions
with TypeScript 6.0.3. The eight-root main workload changed from 209,670
to 212,552 instantiations (+1.37%), and the legacy generic workload from
100,316 to 103,198 (+2.87%); all five runs have identical counters per
variant. Median check times were 0.55 → 0.55 s and 0.36 → 0.36 s,
respectively. The new declaration re-export boundary has a small
deterministic compiler-work trade-off, not a proven elapsed-time regression.
The deep and structural consumer declaration outputs and downstream logs
are byte-identical; all expected invalid diagnostic codes/locations and
completion probes retain their contracts. These results are retained in
the evidence JSON. We accept this modest increase in type work in exchange
for eliminating the large irrelevant runtime bundle contribution, while
preserving the #78 structural signature optimization.
