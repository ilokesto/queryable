import assert from "node:assert/strict";
import {
  createAsyncQuerySequence, createQueryable,
  ENTRIES, LAZY, LEFT_JOIN, LIMIT, MAP, MAP_CONCURRENT, SUM, VALUES, WHERE,
} from "@ilokesto/queryable";
import type { AsyncQuerySequence } from "@ilokesto/queryable";
import { entries, lazy, limit, map, pipe, reduce, where } from "@ilokesto/queryable/operators";

function verify(name: string, actual: unknown, expected: unknown) {
  assert.deepEqual(actual, expected);
  process.stdout.write(`${name}: ${JSON.stringify(actual)}\n`);
}

// F: same predicate and projection, with original keys.
const animals = createQueryable<string | number>({ a: "cat", b: 2, c: "owl", d: "" });
const expectedFilter = [["a", 3], ["c", 3], ["d", 0]];
const symbolFilter: [string, number][] = animals
  [WHERE](animal => typeof animal === "string")
  [MAP](animal => animal.length)[ENTRIES]();
verify("F Symbol", symbolFilter, expectedFilter);
const functionalFilter: [string, number][] = pipe(
  animals,
  where((animal: string | number) => typeof animal === "string"),
  map((animal: string) => animal.length),
  entries,
);
verify("F functional", functionalFilter, expectedFilter);

// A: SUM and the existing general-purpose reduction.
for (const amounts of [createQueryable({ a: 4, b: 1, c: 7 }), createQueryable<number>({})]) {
  const expected = Object.hasOwn(amounts, "a") ? 12 : 0;
  verify("A Symbol", amounts[SUM](amount => amount), expected);
  verify("A functional (reduce)", pipe(amounts, reduce((sum: number, amount: number) => sum + amount, 0)), expected);
}

// J: no functional join export; a pipe stage can call the Symbol explicitly.
const outer = createQueryable({ a: 1, b: 9 });
const inner = createQueryable({ x: 1, y: 1, z: 3 });
const expectedJoin = [["a/x", 1], ["a/y", 1], ["b/none", null]];
verify("J Symbol", outer[LEFT_JOIN](
  inner, amount => amount, amount => amount,
  (_amount, match, key) => [key + "/" + (match.matched ? match.key : "none"), match.matched ? match.value : null],
)[ENTRIES](), expectedJoin);
verify("J functional (hybrid)", pipe(
  outer,
  query => query[LEFT_JOIN](
    inner, amount => amount, amount => amount,
    (_amount, match, key) => [key + "/" + (match.matched ? match.key : "none"), match.matched ? match.value : null],
  ),
  entries,
), expectedJoin);

// L: each arm gets independent callback counters and a fresh input.
for (const arm of ["Symbol", "functional"]) {
  const numbers = createQueryable({ a: 1, b: 2, c: 3, d: 4, e: 5 });
  const predicates: string[] = [];
  const mappers: string[] = [];
  const isEven = (amount: number, key: string) => {
    predicates.push(key);
    return amount % 2 === 0;
  };
  const timesTen = (amount: number, key: string) => {
    mappers.push(key);
    return amount * 10;
  };
  const query = arm === "Symbol"
    ? numbers[LAZY]()[WHERE](isEven)[MAP](timesTen)[LIMIT](1)
    : pipe(numbers, lazy, where(isEven), map(timesTen), limit(1));
  verify(`L ${arm} before terminal`, { predicates, mappers }, { predicates: [], mappers: [] });
  for (let run = 1; run <= 2; run++) {
    verify(`L ${arm} consumption ${run}`, arm === "Symbol" ? query[ENTRIES]() : entries(query), [["b", 20]]);
    verify(`L ${arm} visits ${run}`, { predicates, mappers }, {
      predicates: Array.from({ length: run }, () => ["a", "b"]).flat(),
      mappers: Array.from({ length: run }, () => "b"),
    });
  }
}

// C: shared deterministic external work; no sleeps or latency assertions.
async function concurrency(arm: "Symbol" | "functional (hybrid)", shouldAbort: boolean) {
  const controller = new AbortController();
  const abortReason = new Error("assessment cancellation");
  const events = { active: 0, peak: 0, started: [] as string[], aborted: [] as string[], closed: 0 };
  const { promise: ready, resolve: announceReady } = Promise.withResolvers<void>();
  const { promise: release, resolve: releaseWork } = Promise.withResolvers<void>();
  const { promise: closed, resolve: announceClosed } = Promise.withResolvers<void>();
  const source = createAsyncQuerySequence(function* () {
    try {
      yield ["a", 1] as const;
      yield ["b", 2] as const;
      yield ["c", 3] as const;
    } finally {
      events.closed++;
      announceClosed();
    }
  }, { signal: controller.signal });
  async function externalWork(amount: number, key: string, signal: AbortSignal) {
    signal.throwIfAborted();
    events.active++;
    events.peak = Math.max(events.active, events.peak);
    events.started.push(key);
    try {
      await new Promise<void>((resolve, reject) => {
        function onAbort() {
          assert.equal(signal.reason, abortReason);
          events.aborted.push(key);
          reject(signal.reason);
        }
        signal.addEventListener("abort", onAbort, { once: true });
        void release.then(() => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        });
        if (events.started.length === 2) {
          announceReady();
        }
      });
      return amount * 10;
    } finally {
      events.active--;
    }
  }

  // Functional adapters are synchronous-only, so both mapping and terminal
  // need Symbol escape hatches in the functional arm.
  const result = arm === "Symbol"
    ? source[MAP_CONCURRENT](externalWork, { concurrency: 2 })[VALUES]()
    : pipe(
      source,
      (query: AsyncQuerySequence<number>) => query[MAP_CONCURRENT](externalWork, { concurrency: 2 }),
      query => query[VALUES](),
    );
  const settled = result.then(
    amounts => ({ amounts, error: undefined }),
    (error: unknown) => ({ amounts: undefined, error }),
  );
  await ready;
  if (shouldAbort) {
    controller.abort(abortReason);
  } else {
    releaseWork();
  }
  const outcome = await settled;
  await closed;
  releaseWork();
  const label = `C ${arm} ${shouldAbort ? "cancel" : "normal"}`;
  verify(label, {
    amounts: outcome.amounts,
    sameReason: outcome.error === abortReason,
    unexpectedError: outcome.error !== undefined && outcome.error !== abortReason,
    ...events,
  }, shouldAbort ? {
    amounts: undefined, sameReason: true, unexpectedError: false, active: 0, peak: 2,
    started: ["a", "b"], aborted: ["a", "b"], closed: 1,
  } : {
    amounts: [10, 20, 30], sameReason: false, unexpectedError: false, active: 0, peak: 2,
    started: ["a", "b", "c"], aborted: [], closed: 1,
  });
}

// A broken cancellation handshake must fail rather than hang the assessment.
const watchdog = setTimeout(() => {
  process.stderr.write("Async assessment did not complete\n");
  process.exit(1);
}, 5000);
try {
  for (const arm of ["Symbol", "functional (hybrid)"] as const) {
    await concurrency(arm, false);
    await concurrency(arm, true);
  }
} finally {
  clearTimeout(watchdog);
}
