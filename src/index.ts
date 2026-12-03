// Keep the public barrel separate from synchronous prototype initialization.
export { createQueryable, createQuerySequence, iterateEntries, iterateValues } from "./sync.js";
export type { Queryable, QuerySequence, QuerySequenceOptions } from "./sync.js";
export { isDefined, isNonNullish, negate } from "./predicates.js";
export type { Truthy } from "./predicates.js";
export { MAX_BY, MIN_BY, NTH_BY, RANK_BY, SORT_BY, TOP_K } from "./ordering.js";
export type { OrderKey, OrderRule, OrderRules } from "./ordering.js";
export { EACH, PARTITION, SCAN, TAP, THROUGH } from "./stateful.js";
export { DISTINCT, DISTINCT_BY, DISTINCT_UNTIL_CHANGED, DISTINCT_UNTIL_CHANGED_BY } from "./distinct.js";
export { AVERAGE, COUNT_BY, MAX, MIN, REDUCE_BY, STATS, SUM } from "./aggregation.js";
export type { NumericStats } from "./aggregation.js";
export { FINALIZE, ON_COMPLETE } from "./lifetime.js";
export type { ConsumptionOutcome } from "./lifetime.js";
export { MAP_CONCURRENT } from "./concurrency.js";
export type { ConcurrentMapOptions } from "./concurrency.js";
export { FALLBACK, createRetryAsyncQuerySequence } from "./recovery.js";
export type { AsyncFallbackFactory } from "./recovery.js";
export { AT, EVERY, FIND_ENTRY, FIRST_OR, FIRST_OR_ELSE, INCLUDES, IS_EMPTY, LAST, SINGLE } from "./lookup.js";
export { DROP_LAST, DROP_WHILE, SKIP, TAKE_LAST, TAKE_WHILE } from "./bounds.js";
export { GROUP_JOIN, INNER_JOIN, LEFT_JOIN } from "./joins.js";
export type { JoinEntry, JoinMatch, LeftJoinMatch } from "./joins.js";
export { DIFFERENCE, INTERSECTION, UNION } from "./sets.js";
export { CONCAT, ZIP, FLAT_MAP } from "./combine.js";
export { CHUNK, WINDOW, PAIRWISE, SPLIT, PARTITION_BY } from "./windows.js";
export type { EntryBuffer, EntryPair, WindowEntry } from "./windows.js";
export { BFS, DFS } from "./traversal.js";
export type { ChildrenSelector, TraversalContext, TraversalKeySelector, TraversalNode, TraversalOptions } from "./traversal.js";
export { DuplicateKeyError } from "./entries.js";
export type { EntrySourceFactory, KeyCollisionPolicy } from "./entries.js";
export {
  compose, count, entries, find, first, lazy, limit, map, mapQuery, pick, pipe,
  reduce, some, sort, toObject, values, where, whereQuery,
} from "./functional.js";
export { createShapeQueryable } from "./shape.js";
export type { ShapeEntry, ShapeQueryable, ShapeSnapshot } from "./shape.js";
export { createAsyncQuerySequence, iterateAsyncEntries, iterateAsyncValues } from "./async.js";
export type { AsyncEntrySourceFactory, AsyncQuerySequence, AsyncQuerySequenceOptions } from "./async.js";
export {
  COUNT, ENTRIES, FIND, FIRST, GROUP_BY, GROUP_BY_MAP, GROUP_BY_PROP, KEYS,
  LAZY, LIMIT, MAP, PICK, REDUCE, SOME, SORT, TO_MAP, TO_OBJECT, TO_SET, VALUES, WHERE,
} from "./core-symbols.js";
