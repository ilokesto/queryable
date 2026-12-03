# Functional type-cost candidate (#78)

The accepted change in `src/functional.ts` inserts a cheap, necessary
string-index-signature test before the existing `Queryable<unknown>` mode
classification. Every `Queryable<T>` has a string index signature, whereas
ordinary `QuerySequence<T>` does not. The second, original structural test
is retained for indexed sequences and other structural receivers. The
conditional remains distributive over unions. No operation's receiver
constraint, `Value` inference, overload, or runtime code changes.

## Reproduce

Use `run.mjs` as described in [BASELINE.md](./BASELINE.md), with the same eight
producer roots. The separate `tests/fixtures/consumer/functional-contracts.ts`
regression fixture, `functional-contracts-invalid.ts` and `deep-downstream.ts`
compile after, not during, timed measurements. The same structural
contract fixture and its negative cases are checked in the packed-consumer
CI gate, including downstream declarations, without type suppressions.

Candidate declaration hash:
`7001544ffd216e34c898c2a8c11e9d7cd6abdd5e05845c3296c9712dbfb811a1`.
The build includes the simultaneous #74 runtime-only change, but a recursive
comparison of the independent emitted distributions confirmed that the sole
changed declaration is `functional.d.ts`; the only other differing file is
`fusion.js`. The `functional.js` bytes are unchanged.

### Five fresh compiler processes

| Run | Baseline check (s) | Candidate check (s) | Baseline total (s) | Candidate total (s) | Baseline memory (K) | Candidate memory (K) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.63 | 0.68 | 0.76 | 0.81 | 220829 | 219349 |
| 2 | 0.64 | 0.60 | 0.76 | 0.73 | 225938 | 218257 |
| 3 | 0.65 | 0.61 | 0.77 | 0.73 | 224154 | 219702 |
| 4 | 0.61 | 0.58 | 0.73 | 0.70 | 224787 | 217860 |
| 5 | 0.73 | 0.59 | 0.95 | 0.71 | 223063 | 219586 |
| Median | 0.64 | 0.60 | 0.76 | 0.73 | 224154 | 219349 |

Raw counters below were identical on every run of the respective build.

| Counter | Baseline | Candidate |
| --- | ---: | ---: |
| Files | 96 | 96 |
| Symbols | 176700 | 173808 |
| Types | 86030 | 84591 |
| Instantiations | 242965 | 236775 |
| Assignability cache size | 26525 | 26185 |
| Identity cache size | 158 | 158 |
| Subtype cache size | 10475 | 10475 |
| Strict subtype cache size | 29 | 29 |

The accepted candidate saves 6,190 instantiations (2.55%), 1,439 types (1.67%),
and 4,805K median reported memory (2.14%) on the complete consumer workload.
Median check time is 6.25% lower, but individual measurements overlap and
are too short to claim a stable timing gain. An earlier five-run check of
the same declaration hash confirmed the exact counters above and measured
0.60, 0.60, 0.60, 0.58, 0.61 s.

An independent recheck after integrating the structural receiver fixture
into the packed CI gate reproduced both declaration hashes and all exact
type/instantiation counters. Its five baseline check times were
0.62, 0.61, 0.62, 0.62, 0.65 s; the candidate times were
0.62, 0.62, 0.62, 0.60, 0.64 s. Both medians are 0.62 s.
Baseline median compiler memory was 224,883K, candidate 218,717K.
This confirms the deterministic type-work reduction, not a repeatable
wall-clock speedup. The extra correctness fixtures are outside the measured
eight roots; all three new invalid receiver cases produced TS2345 in both
independently packed distributions.

### CPU and trace summaries

Self sample times from separate CPU-profile captures (ms; one capture each,
not medians):

| Function | Baseline | Candidate |
| --- | ---: | ---: |
| recursiveTypeRelatedTo | 25.21 | 25.96 |
| getObjectTypeInstantiation | 19.79 | 16.58 |
| isRelatedTo | 18.17 | 16.29 |
| getReducedApparentType | 16.88 | 9.04 |
| instantiateTypeWorker | 14.12 | 5.75 |
| propertiesRelatedTo | 10.79 | 11.84 |
| structuredTypeRelatedToWorker | 10.75 | 9.04 |

The traced deep functional variable declaration (source offset 708) is
55.96 ms baseline and 49.09 ms candidate. Each trace reports 36 nested
structural comparison events longer than 10 ms. Those counts and sample
times are noisy, not additive, and indicate reduced instantiation work but
do not establish that recursive comparisons have disappeared. The exact
instantiation and type-count reductions are the stronger evidence.

Full raw CPU profiles, trace JSON, and extendedDiagnostics logs remain
at `/tmp/queryable-type-cost-baseline` and `/tmp/queryable-type-cost-final`
on the measurement host and can be regenerated with `run.mjs`. The
checked-in [evidence.json](./evidence.json) retains the original and recheck raw
extendedDiagnostics and diagnostic outputs, emitted declaration excerpts,
completion names, and hashes of the full profile/trace captures.

## Rejected alternative: extract values from VALUES

The trial replaced `Value<Q>` with
`ReturnType<Q[typeof VALUES]>[number]`. This saved 6,503 instantiations
(236,462), yielded 84,281 types, and measured check times
0.59, 0.59, 0.59, 0.60, 0.60 s and memory
211847, 209965, 211389, 210167, 207925K. Nevertheless it is unsafe:

```ts
interface Specialized extends QuerySequence<number> {
  [VALUES](): 1[];
}
declare const specialized: Specialized;
const limited = limit(1)(specialized);
```

The original extracts `number` from the entire query interface and emits
`QuerySequence<number>`; the trial emits `QuerySequence<1>`. Refining one
terminal does not refine every transform. A structurally valid implementation
can return a broader query from `LIMIT` or `PICK`, making the new declaration
a false promise. This is a concrete contract regression, not merely a
possible theoretical objection. The trial is reverted and the regression
is retained in `functional-contracts.ts` with exact expected types.

The packed fixture was independently mutation-checked by substituting only
the generated `functional.d.ts` in a virtual TypeScript compiler host:
the unmodified declaration produced no errors; the terminal-return
shortcut produced TS2344 on both exact `limited` and `picked` type
assertions; removing the second structural `Queryable` guard produced
TS2344 on `mappedIndexed`. The modified declaration was loaded once in each
program, and no persisted source or declaration was changed.

## Acceptance and limitations

- The packed positive fixtures and their declaration emission pass.
- The existing downstream and the added downstream fixtures both pass.
  The latter imports emitted declarations for the deep, structurally
  refined receiver, indexed sequence, and mixed record/sequence examples.
- The added fixture preserves `Queryable<1>`, indexed
  `QuerySequence<string>`, `QuerySequence<number>` for a terminal-refined
  receiver, and the distributive record/sequence union. It rejects async,
  shape-only, and VALUES-only structural receivers.
- Baseline and candidate `deep.d.ts`, the three original invalid diagnostic
  logs, and autocomplete JSON are byte-for-byte identical. The harness and
  packed-consumer tests additionally check the new unsupported receivers
  by diagnostic location/code, without fixing error-message prose.
- #79's annotation-free nested data-last callback remains TS18046
  (`unknown`), and its completion probe still has no entries; the Symbol
  guard returns all 49 string completion names. A nested `where`/`map`
  call must infer its own callback input from the generic factory result
  before the surrounding `pipe` can tie the stages together. The current
  `Transform` has a generic query receiver and conditional result, rather
  than a single concrete contextual input/output pair. The separate
  inference trials below confirm that tempting concrete overload alternatives
  break existing mode inference. Fixing that inference mechanism is a
  separate API-design problem; no widening or partial overload change is
  shipped.
  Annotated data-last stages and annotation-free Symbol chains remain
  supported.

## Contextual-inference candidate trials

[`inference-trials.mjs`](./inference-trials.mjs) uses virtual compile-only
probes against the packed candidate, without editing the public declarations.
It checks the annotation-free filter/map result and the existing exact
direct/piped union, indexed-sequence and record-mode return contracts.
[`inference-trials.json`](./inference-trials.json) records the inferred types
and diagnostic expressions/codes for all twelve variants.

| Trial | Annotation-free filter/map result | Existing mode contract |
| --- | --- | --- |
| Current generic transform | TS18046 | Record and direct/piped union preserved |
| Concrete record and sequence overloads | `number[]` | Record and unions collapse to sequence |
| Generic first, concrete overloads after | `number[]` | Piped union and record collapse to sequence |
| Concrete overloads first, generic last | `number[]` | Direct/piped union and record collapse to sequence |
| Concrete record overload after generic | `number[]` | Piped union rejected (TS2345) |
| Concrete record first or sequence-only variants | `number[]` | Piped union/record precision lost |
| Generic receiver intersection | TS18046 | Mode contract preserved |
| Three specialized `pipe` signatures | TS18046 | Contextual callback still unknown |

The apparent inference fix from concrete overloads is not safe: it
changes precise return types that previously worked or rejects valid calls.
The generic intersection and the tested specialized pipeline signatures
do not address the original error. These trials were rejected, not shipped.
No general impossibility claim is made; a future design may solve this
with an explicitly proposed API contract and broader compatibility review.

Reproduce after `run.mjs` prints its packed consumer directory:

```sh
node bench/type-cost/inference-trials.mjs /path/to/packed/consumer /tmp/inference-trials.json
```

The final combined #74/#78 tree passed `pnpm check` (957 unit and
75 tooling tests, source/test-project typechecks, build and JSDoc), including
the new positive, negative and downstream packed consumer contracts.
The compiled `functional.js` is byte-identical to baseline and the final
declaration hash matches the measured candidate.
