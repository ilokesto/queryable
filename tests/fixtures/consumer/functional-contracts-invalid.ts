import { VALUES, createShapeQueryable, createAsyncQuerySequence } from "@ilokesto/queryable";
import { limit } from "@ilokesto/queryable/operators";

limit(1)(createShapeQueryable({ a: 1 }, ["a"]));
limit(1)(createAsyncQuerySequence(() => [["a", 1]]));
limit(1)({ [VALUES]: () => [1] });
