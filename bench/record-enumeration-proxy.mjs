import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

// A proxy is not created by the library, but a caller can wrap a query.
// Compare observable enumeration, not timing.
for (const dist of process.argv.slice(2)) {
  const { createQueryable, LAZY, ENTRIES, MAP } = await import(pathToFileURL(resolve(dist, "index.js")).href);
  const target = createQueryable({ a: 1, b: 2 });
  const trace = [];
  const proxy = new Proxy(target, {
    ownKeys(object) { trace.push("ownKeys"); return Reflect.ownKeys(object); },
    getPrototypeOf(object) { trace.push("getPrototypeOf"); return Reflect.getPrototypeOf(object); },
    getOwnPropertyDescriptor(object, key) { trace.push(`descriptor:${String(key)}`); return Reflect.getOwnPropertyDescriptor(object, key); },
    get(object, key, receiver) { trace.push(`get:${String(key)}`); return Reflect.get(object, key, receiver); },
  });
  const view = proxy[LAZY]()[MAP]((value, key) => { trace.push(`map:${key}`); return value; });
  trace.length = 0;
  const result = view[ENTRIES]();
  const q = createQueryable({ a: 1, b: 2 });
  const original = Object.getPrototypeOf(q);
  const inherited = Object.create(original);
  Object.defineProperty(inherited, "c", { enumerable: true, writable: true, value: 3 });
  const replacedPrototype = q[LAZY]()[MAP]((v, k) => {
    if (k === "a") {
      Object.setPrototypeOf(q, inherited);
      q.c = 30;
    }
    return v;
  })[ENTRIES]();
  console.log(JSON.stringify({ dist, result, trace, replacedPrototype }));
}
