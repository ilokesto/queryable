import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
assert.ok(process.argv[2], "Supply the baseline packed consumer directory printed by run.mjs");
const baseline = resolve(process.argv[2]);
const declaration = "node_modules/@ilokesto/queryable/dist/functional.d.ts";
const original = await readFile(join(baseline, declaration), "utf8");
const indexDeclaration = "node_modules/@ilokesto/queryable/dist/index.d.ts";
const originalIndex = await readFile(join(baseline, indexDeclaration), "utf8");
function firstOperator(index, operator) {
  const start = index.indexOf("interface Operations<T, M extends Mode>");
  const first = index.indexOf("\n    /**", start);
  const signature = index.indexOf(`\n    [${operator}]`, first);
  assert.ok(start >= 0 && first >= 0 && signature >= first);
  const begin = index.lastIndexOf("\n    /**", signature);
  const end = index.indexOf(";\n", signature) + 1;
  const block = index.slice(begin, end);
  return index.slice(0, first) + block + index.slice(first, begin) + index.slice(end);
}
const mapped = "type Mapped<Q, U> = Q extends Queryable<unknown> ? Queryable<U> : QuerySequence<U>;";
const transform = "interface Transform<T, U> {\n    <Q extends QuerySequence<T>>(query: Q): Mapped<Q, U>;\n}";
assert.ok(original.includes(mapped) && original.includes(transform), "Expected baseline signatures");
const variants = {
  baseline: original,
  rejectedPrecheck: original.replace(mapped,
    "type Mapped<Q, U> = Q extends Record<string, unknown> ? Q extends Queryable<unknown> ? Queryable<U> : QuerySequence<U> : QuerySequence<U>;"),
  sequenceFirstUnion: original.replace(transform, transform.replace("Q extends QuerySequence<T>", "Q extends QuerySequence<T> | Queryable<T>")),
  recordFirstUnion: original.replace(transform, transform.replace("Q extends QuerySequence<T>", "Q extends Queryable<T> | QuerySequence<T>")),
  functionAlias: original.replace(transform, "type Transform<T, U> = <Q extends QuerySequence<T>>(query: Q) => Mapped<Q, U>;"),
  objectAlias: original.replace(transform, "type Transform<T, U> = { <Q extends QuerySequence<T>>(query: Q): Mapped<Q, U>; };"),
  inlineConditional: original.replace(transform, transform.replace("Mapped<Q, U>", "Q extends Queryable<unknown> ? Queryable<U> : QuerySequence<U>")),
  inlineAlias: original.replace(transform, "type Transform<T, U> = <Q extends QuerySequence<T>>(query: Q) => Q extends Queryable<unknown> ? Queryable<U> : QuerySequence<U>;"),
  constrainedMapped: original.replace("type Mapped<Q, U>", "type Mapped<Q extends QuerySequence<unknown>, U>"),
  transformInputVariance: original.replace("interface Transform<T, U>", "interface Transform<in T, U>"),
  transformOutputVariance: original.replace("interface Transform<T, U>", "interface Transform<T, out U>"),
  transformBothVariance: original.replace("interface Transform<T, U>", "interface Transform<in T, out U>"),
  queryableCovariance: original,
  operationsValueCovariance: original,
  operationsModeCovariance: original,
  queryableInvariant: original,
  operationsValueInvariant: original,
  transformInvariant: original.replace("interface Transform<T, U>", "interface Transform<in out T, in out U>"),
  pickFirst: original,
  limitFirst: original,
  mapFirst: original,
  lazyFirst: original,
};
const indexVariants = {
  queryableCovariance: originalIndex.replace("interface Queryable<T>", "interface Queryable<out T>"),
  operationsValueCovariance: originalIndex.replace("interface Operations<T, M extends Mode>", "interface Operations<out T, M extends Mode>"),
  operationsModeCovariance: originalIndex.replace("interface Operations<T, M extends Mode>", "interface Operations<T, out M extends Mode>"),
  queryableInvariant: originalIndex.replace("interface Queryable<T>", "interface Queryable<in out T>"),
  operationsValueInvariant: originalIndex.replace("interface Operations<T, M extends Mode>", "interface Operations<in out T, M extends Mode>"),
  pickFirst: firstOperator(originalIndex, "PICK"),
  limitFirst: firstOperator(originalIndex, "LIMIT"),
  mapFirst: firstOperator(originalIndex, "MAP"),
  lazyFirst: firstOperator(originalIndex, "LAZY"),
};
const main = ["consumer.ts", "streams.ts", "functional.ts", "modules.ts", "shape.ts", "migration-example.ts", "family-examples.ts", "deep.ts"];
const legacy = ["functional-contracts.ts", "functional-legacy-client.ts"];
const tsc = join(root, "node_modules/typescript/lib/tsc.js");
const options = ["--target", "es2022", "--module", "nodenext", "--moduleResolution", "nodenext",
  "--strict", "--noUncheckedIndexedAccess", "--exactOptionalPropertyTypes", "--verbatimModuleSyntax",
  "--types", "./empty", "--noEmit", "--extendedDiagnostics"];

function measure(consumer, roots) {
  let output;
  let exit = 0;
  try {
    output = execFileSync(process.execPath, [tsc, ...options, ...roots], { cwd: consumer, encoding: "utf8" });
  } catch (error) {
    if (error.status !== 2) {
      throw error;
    }
    output = error.stdout;
    exit = error.status;
  }
  const number = label => Number(output.match(new RegExp(`^${label}:\\s+(\\d+(?:\\.\\d+)?)`, "m"))?.[1]);
  const errors = [...output.matchAll(/^(.+?)\((\d+),\d+\): error TS(\d+):/gm)]
    .map(match => ({ file: match[1], line: Number(match[2]), code: Number(match[3]) }));
  return { exit, errors, instantiations: number("Instantiations"), types: number("Types"),
    checkSeconds: number("Check time"), raw: output };
}

const scratch = await mkdtemp(join(os.tmpdir(), "queryable-type-screen-"));
const results = [];
try {
  const selected = process.argv.slice(4);
  for (const [name, text] of Object.entries(variants)) {
    if (selected.length && !selected.includes(name)) {
      continue;
    }
    const consumer = join(scratch, name);
    await cp(baseline, consumer, { recursive: true });
    await writeFile(join(consumer, declaration), text);
    if (indexVariants[name]) {
      assert.notEqual(indexVariants[name], originalIndex, `Unchanged ${name}`);
      await writeFile(join(consumer, indexDeclaration), indexVariants[name]);
    }
    results.push({ name, main: measure(consumer, main), legacy: measure(consumer, legacy) });
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
const report = { node: process.version, variants: results };
const json = `${JSON.stringify(report, null, 2)}\n`;
if (process.argv[3]) {
  await writeFile(process.argv[3], json);
} else {
  process.stdout.write(json);
}
