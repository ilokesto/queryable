import assert from "node:assert/strict";
import { createAsyncQuerySequence, MAP_CONCURRENT, VALUES } from "@ilokesto/queryable";
import { pipe } from "@ilokesto/queryable/operators";

async function scenario(abort: boolean) {
    const controller = new AbortController();
    const reason = new Error("cancel");
    const bothStarted = Promise.withResolvers<void>();
    const secondDone = Promise.withResolvers<void>();
    const allStopped = Promise.withResolvers<void>();
    const gates = new Map([1, 2, 3].map(value => [value, Promise.withResolvers<void>()]));
    const forwarded: unknown[] = [];
    const started: string[] = [];
    const finished: string[] = [];
    let running = 0;
    let peak = 0;
    let closed = 0;

    async function* source(): AsyncGenerator<[string, number]> {
        try {
            yield ["a", 1];
            yield ["b", 2];
            yield ["c", 3];
        } finally {
            closed++;
        }
    }
    const result = pipe(
        createAsyncQuerySequence(source, { signal: controller.signal }),
        query => query[MAP_CONCURRENT](async (value, key, signal) => {
            running++;
            peak = Math.max(peak, running);
            started.push(key);
            const canceled = Promise.withResolvers<never>();
            const onAbort = () => {
                forwarded.push(signal.reason);
                canceled.reject(signal.reason);
            };
            signal.addEventListener("abort", onAbort, { once: true });
            if (started.length === 2) {
                bothStarted.resolve();
            }
            try {
                await Promise.race([gates.get(value)?.promise, canceled.promise]);
                finished.push(key);
                return value * 10;
            } finally {
                signal.removeEventListener("abort", onAbort);
                running--;
                if (value === 2) {
                    secondDone.resolve();
                }
                if (running === 0) {
                    allStopped.resolve();
                }
            }
        }, { concurrency: 2, ordered: true }),
        query => query[VALUES](),
    );

    await bothStarted.promise;
    assert.deepEqual(started, ["a", "b"]);
    assert.equal(running, 2);
    if (abort) {
        const rejection = assert.rejects(result, error => error === reason);
        controller.abort(reason);
        await rejection;
        await allStopped.promise;
        assert.equal(forwarded.length, 2);
        assert.equal(forwarded[0], reason);
        assert.equal(forwarded[1], reason);
        assert.deepEqual(started, ["a", "b"]);
    } else {
        gates.get(2)?.resolve();
        await secondDone.promise;
        gates.get(1)?.resolve();
        gates.get(3)?.resolve();
        assert.deepEqual(await result, [10, 20, 30]);
        assert.equal(finished[0], "b");
        assert.deepEqual(forwarded, []);
    }
    assert.equal(peak, 2);
    assert.equal(closed, 1);
    assert.equal(running, 0);
}

await scenario(false);
await scenario(true);
