// Declaration emitted by the previous package for a consumer's generic map wrapper.
import type { QuerySequence } from "@ilokesto/queryable";
export declare function format<Q extends QuerySequence<number>>(q: Q): Q extends import("@ilokesto/queryable").Queryable<unknown> ? import("@ilokesto/queryable").Queryable<string> : QuerySequence<string>;
