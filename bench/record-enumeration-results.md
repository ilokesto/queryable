# Live record enumeration investigation (#107)

**Decision: retain guarded `for-in`; no runtime change.** The unconditional
keys snapshot changes an existing observable traversal, and a guarded
candidate does not establish a repeatable prefix improvement.

Baseline `723eb5d25139055cada87231776c9ad9432ab669`, Node 24.22.1,
pnpm 12.25.1, Darwin arm64 Apple M4 Pro. #106 showed that prepared record
prefix timing remains hundreds of microseconds for both native loop and
Queryable, even with ten predicate calls and five projections. We isolate
source enumeration from downstream iteration instead of blaming fusion.

## Candidates and method

Build separate copies of the baseline and the two candidate distributions.
The only change in each candidate is in `recordEntries` in `src/sync.ts`:

1. **Keys:** replace `for (const key in record)` with a fresh `Object.keys(record)`
   array and indexed loop. Keep per-key `Object.hasOwn` and lazy property read.
2. **Guarded:** use the keys candidate only when
   `Object.getPrototypeOf(record) === queryablePrototype`; otherwise retain
   the original `for-in` loop. The shared prototype is frozen and null-rooted.
   No cached keys are used.

```ts
const keys = Object.keys(record);
for (let index = 0; index < keys.length; index++) {
  const key = keys[index]!;
  if (Object.hasOwn(record, key)) yield [key, record[key] as T];
}
```

```sh
node --expose-gc bench/record-enumeration.mjs /path/to/baseline/dist /tmp/record-base.json
node --expose-gc bench/record-enumeration.mjs /path/to/keys/dist /tmp/record-keys.json
node --expose-gc bench/record-enumeration.mjs /path/to/guarded/dist /tmp/record-guarded.json
node --expose-gc bench/record-enumeration.mjs /path/to/baseline/dist /tmp/record-repeat.json
node bench/record-enumeration-proxy.mjs /path/to/baseline/dist /path/to/keys/dist /path/to/guarded/dist
```

The harness uses 64, 2,048, and 16,384 noninteger own string keys.
Each size has ten public/diagnostic workloads: key snapshot; native
prefix for-in and keys loops; first pull and FIRST; COUNT; short
WHERE/MAP five-result prefix and full result; VALUES; and end-to-end
copy + prefix. Source construction is excluded except the end-to-end
case. All outputs are independently verified before and after timing.
One warmup batch, five serial timed batches, explicit GC outside the
timer, `max(12, ceil(160000 / size))` operations per batch.
Separate CPU and sampled heap profiles run five of the workloads at
16,384 keys, 150 operations after 20 warmups. Sampling interval 32 KiB,
including objects collected by minor/major GC.

## Observed measurements

Median ms per batch. Baseline pools ten measurements from the first
and repeat passes; both candidates have five samples. Run order was
baseline, keys, guarded, baseline repeat.

| Size / workload | Baseline | Keys | Guarded |
| --- | ---: | ---: | ---: |
| 64 first pull | 1.834 | 1.652 | 2.038 |
| 64 short prefix | 3.370 | 3.139 | 3.714 |
| 64 short full | 9.927 | 8.513 | 9.916 |
| 64 VALUES | 6.745 | 5.402 | 5.639 |
| 64 end-to-end prefix | 9.058 | 8.264 | 9.701 |
| 2,048 first pull | 2.301 | 2.093 | 2.481 |
| 2,048 short prefix | 2.455 | 2.174 | 2.728 |
| 2,048 short full | 12.214 | 9.726 | 11.980 |
| 2,048 VALUES | 7.841 | 6.310 | 8.128 |
| 2,048 end-to-end prefix | 14.479 | 12.738 | 18.955 |
| 16,384 first pull | 12.220 | 12.234 | 13.330 |
| 16,384 short prefix | 12.677 | 11.389 | 13.214 |
| 16,384 short full | 25.194 | 22.175 | 26.229 |
| 16,384 VALUES | 20.434 | 17.631 | 21.164 |
| 16,384 end-to-end prefix | 42.526 | 38.537 | 46.876 |

At 16,384 keys in the first baseline pass, isolated Object.keys batch
median is 11.500 ms, native prefix for-in 12.035 ms, native prefix
with keys 11.846 ms, and public prepared prefix 11.600 ms. These
short measurements all heavily include enumeration: do not subtract
their small differences as a precise per-tuple cost. The guarded run
also has slower native controls, so timing changes alone are noisy.
It does not establish the desired significant prefix gain.

Independent 16,384-key short-prefix profile:

| Variant | recordEntries CPU self ms | Total sampled allocation bytes |
| --- | ---: | ---: |
| Baseline | 151.917 | 39,425,176 |
| Keys | 144.833 | 39,590,064 |
| Guarded | 181.584 | 39,097,816 |
| Baseline repeat | 170.709 | 40,048,728 |

The initial baseline attributes 39,162,624 of 39,425,176 sampled
bytes to `recordEntries`. This profile includes V8 enumeration and
generator work; it does not isolate exact engine-internal allocation
counts. Keys and guarded profiles still pay the full key-array cost.
Pre-GC and post-GC heap snapshots are also retained, not treated as
peak RSS, total allocation or output-retained size.

## Observable semantics

The plain keys candidate passes ordinary output, fresh consumption,
late getter failure/short-circuit, numeric and special key order,
and deletion/addition/reentry probes. It fails the custom-prototype
case: the original enumeration includes an inherited enumerable key
that becomes own before its visit (after `a` and `c`); a fresh
Object.keys snapshot excludes it entirely. These are observed results
on the pinned Node/V8 runtime, not a new universal specification of
for-in dynamic prototype mutation.

The guarded candidate retains that result through its fallback,
but a caller-provided proxy still sees a changed sequence of traps:
baseline ownKeys then getPrototypeOf then per-entry descriptor reads;
guarded getPrototypeOf before ownKeys and descriptors for all keys
before the first callback. This can change observable failure order
and side effects. The plain keys case also changes trap behavior.
No contract requires users to accept a new traversal order merely
for a local speedup. A cached keys array would more clearly violate
fresh/live addition/deletion and reentrant consumption.

Keep the original implementation and add regression tests for
mid-consumption own-key addition/deletion/value changes and the
observed inherited-becomes-own behavior. Existing getter, callback,
reentry and short-circuit contracts remain intact. No public runtime
or dependency change. `record-enumeration-evidence.json` contains
all four passes, profile summaries/hashes, exact emitted module hashes,
and proxy and mutation results. Full profiles can be regenerated by
the commands above.

The next work (#108–#110) will consider different input and consumption
boundaries. This finding does not justify changing an existing mutable
record into a cached or snapshotted structure.
