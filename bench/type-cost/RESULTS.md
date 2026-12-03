# TypeScript consumer-cost and inference investigation (#78)

**Accepted change:** move the existing single `[LAZY]` signature to the
beginning of the private `Operations<T,M>` interface in `src/index.ts`.
Its signature, JSDoc, generic parameters, receiver, and return type are
unchanged, as are every other member and overload. The original functional
`Mapped<Q,U>`, `Value<Q>` and `Transform<T,U>` are preserved exactly.
Only declaration ordering changes; this is not a runtime optimization.

## Why the order matters

The [initial baseline](./BASELINE.md) identified expensive recursive
structural comparisons between Queryable/Operations and their `BFS`
receiver types. The first member of `Operations` was the recursive
traversal operator. TypeScript 6.0.3's checker encounters those
relationships when determining whether a query is a record or sequence.
Moving the simpler, mode-independent `LAZY` return ahead of the recursive
operators reduces type work in the measured compiler. This is an empirical
compiler optimization, not a guaranteed property of TypeScript releases.
The compiler's variance traces still report unreliable recursive
variance, and no variance annotation or new nominal marker is imposed.

We compared every `Operations` AST member by name and declaration text
(including each overload's relative order) and the identical heritage
clauses. Only `LAZY` moved from last to first. The emitted `functional.d.ts`,
`functional.js`, and `index.js` are byte-identical to the original baseline.
The combined build also includes the independently measured #74 change
to `fusion.js`.

## Final paired measurements

Node 24.22.1, pnpm 12.25.1, TypeScript 6.0.3, Apple M4 Pro (Darwin arm64).
Baseline declaration hash from `4e83ce15b33d18c670014bf82ee48c831936b7d0`:
`7512731570b1ab652b410aae614f65493bdfcbb11c5d4059cdb3be5d5d3041c3`.
Accepted candidate declaration hash:
`415641fcf05693f3901cee00536578c073afe52e1d4507c5ae67b274bf8f62d6`.

The same eight packed NodeNext producer roots (simple/deep Symbol and
functional, narrowing, shape, joins, async, modules and streams) form
the `main` workload. A separate `legacy` workload checks a previously
emitted generic provider `.d.ts`, its implementing client, bidirectional
generic stage assignment, and structural receiver/mode contracts. This
is a meaningful additional boundary, not a replacement for the original
workload. Both use strict full library checking, no incremental state,
fresh serial compiler processes, five runs per variant, and no timing
thresholds. CPU profiles and traces are captured separately.

| Workload / metric | Baseline | Accepted | Change |
| --- | ---: | ---: | ---: |
| Main instantiations | 242,965 | 211,958 | -12.76% |
| Main types | 86,030 | 78,448 | -8.81% |
| Main median check (s) | 0.61 | 0.57 | -6.56% |
| Main median memory (K) | 225,041 | 218,588 | -2.87% |
| Legacy instantiations | 127,750 | 102,605 | -19.68% |
| Legacy types | 55,009 | 48,857 | -11.18% |
| Legacy median check (s) | 0.39 | 0.36 | -7.69% |
| Legacy median memory (K) | 155,957 | 164,471 | +5.46% |

Raw counters are identical across each variant's five runs. Memory is the
compiler's reported memory, not peak RSS or total allocation. In
particular, the legacy workload uses more reported memory despite fewer
instantiations: this trade-off is retained rather than claiming all
metrics improved. Check times are local batch measurements, with noise
from scheduling, startup, caches and GC.

| Workload / variant | Check time samples (s) | Total time samples (s) | Memory samples (K) |
| --- | --- | --- | --- |
| Main baseline | 0.68, 0.63, 0.60, 0.60, 0.61 | 0.81, 0.75, 0.72, 0.72, 0.73 | 218518, 225784, 225655, 224776, 225041 |
| Main accepted | 0.58, 0.56, 0.56, 0.59, 0.57 | 0.70, 0.68, 0.68, 0.71, 0.70 | 218989, 219656, 218287, 216560, 218588 |
| Legacy baseline | 0.39, 0.39, 0.38, 0.38, 0.39 | 0.50, 0.50, 0.48, 0.49, 0.49 | 157009, 155957, 156468, 155811, 155731 |
| Legacy accepted | 0.36, 0.37, 0.35, 0.37, 0.35 | 0.47, 0.47, 0.47, 0.48, 0.47 | 163715, 163357, 164471, 170009, 165385 |

Selected self-sample times (ms, one separate CPU profile per workload):

| Compiler frame | Main base | Main accepted | Legacy base | Legacy accepted |
| --- | ---: | ---: | ---: | ---: |
| recursiveTypeRelatedTo | 35.50 | 30.62 | 13.04 | 11.42 |
| getObjectTypeInstantiation | 21.25 | 15.79 | 5.75 | 4.25 |
| isRelatedTo | 15.08 | 10.29 | 5.63 | 8.46 |
| getReducedApparentType | 12.33 | 5.58 | 9.12 | 9.12 |
| instantiateTypeWorker | 8.83 | 9.04 | 10.13 | 6.17 |
| propertiesRelatedTo | 5.13 | 7.29 | 9.33 | 6.25 |
| structuredTypeRelatedToWorker | 8.33 | 7.79 | 7.79 | 6.88 |

Trace events `structuredTypeRelatedTo` longer than 10 ms numbered
37→41 in main and 18→15 in legacy. These are nested, non-additive
samples, not a proof that every recursive comparison is cheaper. The
deterministic instantiation/type counts across the two independent
consumer workloads are the stronger evidence.

[`evidence.json`](./evidence.json) contains the original and final raw
diagnostic outputs, emitted declaration excerpts, completions, all repeated
metrics, and profile/trace summary and hashes. `final-baseline` and
`final-candidate` identify this pair; earlier `precheck-rejected` and
`union-rejected` observations are not final results. Full profiles and
traces are generated by `run.mjs` and retained on the measurement host at
`/tmp/queryable-type-cost-order-baseline` and
`/tmp/queryable-type-cost-order-candidate`.

## Rejected candidates and compatibility evidence

The initial functional `Mapped` precheck reduced main instantiations
to 236,775, but independent review found a real generic declaration
regression. The previous package emitted this provider declaration:

```ts
export declare function format<Q extends QuerySequence<number>>(q: Q):
  Q extends Queryable<unknown> ? Queryable<string> : QuerySequence<string>;
```

A downstream implementation `const myFormat: typeof format = q =>
map((n: number) => String(n))(q)` failed with TS2322 after the additional
conditional was inserted. Concrete receiver tests alone missed this.
The exact baseline `.d.ts` and client are now in
`tests/fixtures/consumer/functional-legacy-provider.d.ts` and
`functional-legacy-client.ts`, also compiled by the packed NodeNext CI
gate. The fixture checks both directions of generic stage assignment.
The rejected precheck was reverted; the final candidate passes.

Other trials were screened in fresh copies of the exact baseline packed
consumer using the real `tsc` CLI; [compat-screening.mjs](./compat-screening.mjs)
and [compat-screening.json](./compat-screening.json) preserve commands,
diagnostics and raw measurements. Examples:

| Trial | Main instantiations | Legacy instantiations | Decision |
| --- | ---: | ---: | --- |
| Baseline | 242,965 | 127,750 | Reference |
| String-index precheck | 236,775 | 130,945 | Reject: generic TS2322 |
| Transform sequence/record union bound | 242,707 | 143,668 | Reject: legacy cost regression |
| Inline conditional in generic Transform | 242,916 | 127,734 | Negligible improvement |
| Covariant Operations value | 116,914 | 66,091 | Reject: TS2636 |
| Invariant Queryable value | 202,682 | 107,987 | Reject: concrete mode/narrowing type assertions fail |
| Put MAP first | 236,869 | 127,663 | Smaller improvement |
| Put LAZY first | 211,958 | 102,605 | Adopt |

Extracting `Value<Q>` from `ReturnType<Q[typeof VALUES]>[number]` was
also rejected: a structurally valid `QuerySequence<number>` with a
refined `VALUES(): 1[]` incorrectly returned `QuerySequence<1>` from
`limit` and `pick`. The original full-query value extraction remains.
The `functional-contracts.ts` fixture guards that result and the
indexed-sequence/record distinction. Virtual declaration mutations
reproduced TS2344 on `limited`/`picked` for the terminal shortcut and
on `mappedIndexed` when the full structural test was replaced with an
index-only check. No suppression or type widening is used.

## Contextual-inference findings (#79 follow-up)

The annotation-free nested data-last callback remains TS18046 (`unknown`),
and the language-service probe still returns zero member completions
versus 49 for the Symbol chain. Annotated data-last stages work, and
the three original diagnostic logs, completion list, deep and structural
fixture declarations are byte-identical. The new invalid receiver fixture
retains the same diagnostic locations and TS2345 codes; the list of
example missing method names in its prose changes with member order.

[`inference-trials.mjs`](./inference-trials.mjs) uses virtual compile-only
probes against the packed final candidate. [`inference-trials.json`](./inference-trials.json)
records inferred types and diagnostic expressions/codes for twelve alternatives.

| Trial | Annotation-free result | Existing mode contract |
| --- | --- | --- |
| Current generic transform | TS18046 | Record and direct/piped union preserved |
| Concrete record and sequence overloads | `number[]` | Record and unions collapse to sequence |
| Generic first, concrete overloads after | `number[]` | Piped union and record collapse to sequence |
| Concrete overloads first, generic last | `number[]` | Direct/piped union and record collapse to sequence |
| Concrete record overload after generic | `number[]` | Piped union rejected (TS2345) |
| Concrete record first or sequence-only variants | `number[]` | Piped union/record precision lost |
| Generic receiver intersection | TS18046 | Mode contract preserved |
| Three specialized `pipe` signatures | TS18046 | Contextual callback still unknown |

An apparent inference fix via concrete overloads is unsafe because it
regresses existing precise results. The intersection and three tested
specialized pipeline signatures fail to address the issue. No general
impossibility claim is made: further design of an explicitly compatible
API is a distinct follow-up, not grounds to weaken the existing contract.

## Reproduction and verification

Use the pinned toolchain, independent baseline/candidate builds and a
fresh output directory:

```sh
node bench/type-cost/run.mjs /path/to/baseline/dist /tmp/type-baseline
node bench/type-cost/run.mjs /path/to/candidate/dist /tmp/type-candidate
node bench/type-cost/compat-screening.mjs /path/to/baseline/packed/consumer /tmp/type-screen.json
node bench/type-cost/inference-trials.mjs /path/to/candidate/packed/consumer /tmp/inference-trials.json
```

`run.mjs` prints each temporary consumer location. It checks positive
inputs, declaration emission, downstream declarations (including the
legacy generic client), specific invalid receiver/operation diagnostics
by location and code, and autocomplete. No diagnostic message prose or
compiler time is pinned as a test. The packed CI test also runs the
positive/negative/downstream contract fixtures. Both separately packed
final distributions pass. The final program signatures and existing
runtime behavior are unchanged.

The final combined #74/#78 tree passed `pnpm check` on Node 24.22.1 and
pnpm 12.25.1 (957 unit tests, 75 tooling tests, source/test-project
typechecks, build and JSDoc). The legacy-emitted generic client failed
on the rejected precheck before the final candidate passed.
