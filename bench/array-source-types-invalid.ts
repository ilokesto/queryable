import { createArraySequencePrototype } from "../dist/sync.js";
import { MAP } from "../dist/index.js";

createArraySequencePrototype({ a: 1 });
createArraySequencePrototype([1, 2])[MAP](value => value * 2);
