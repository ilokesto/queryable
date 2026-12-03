import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import ts from "typescript";

const root = resolve(import.meta.dirname, "../..");
const dist = resolve(process.argv[2] ?? join(root, "dist"));
const out = resolve(process.argv[3] ?? join(root, "bench/type-cost/output"));
const work = mkdtempSync(join(tmpdir(), "queryable-type-cost-"));
const staging = join(work, "staging");
const consumer = join(work, "consumer");
const installed = join(consumer, "node_modules/@ilokesto/queryable");
mkdirSync(staging);
mkdirSync(out, { recursive: true });
cpSync(dist, join(staging, "dist"), { recursive: true });
for (const file of ["package.json", "README.md", ".npmignore"]) cpSync(join(root, file), join(staging, file));
const packed = JSON.parse(execFileSync("npm", ["pack", "--json", "--ignore-scripts"], { cwd: staging, encoding: "utf8" }))[0];
mkdirSync(installed, { recursive: true });
execFileSync("tar", ["-xzf", join(staging, packed.filename), "--strip-components=1", "-C", installed]);
cpSync(join(root, "tests/fixtures/consumer"), consumer, { recursive: true });
cpSync(join(import.meta.dirname, "deep.ts"), join(consumer, "deep.ts"));
cpSync(join(import.meta.dirname, "deep-downstream.ts"), join(consumer, "deep-downstream.ts"));
cpSync(join(root, "bench/assessment/diagnostics.ts"), join(consumer, "assessment-invalid.ts"));
writeFileSync(join(consumer, "package.json"), '{"private":true,"type":"module"}\n');
const tsc = join(root, "node_modules/typescript/lib/tsc.js");
const opts = ["--target", "es2022", "--module", "nodenext", "--moduleResolution", "nodenext", "--strict",
  "--noUncheckedIndexedAccess", "--exactOptionalPropertyTypes", "--verbatimModuleSyntax", "--types", "./empty"];
writeFileSync(join(consumer, "empty.d.ts"), "");
const main = ["consumer.ts", "streams.ts", "functional.ts", "modules.ts", "shape.ts", "migration-example.ts", "family-examples.ts", "deep.ts"];
const legacy = ["functional-contracts.ts", "functional-legacy-client.ts"];
const run = (args, allowErrors = false) => {
  try {
    return execFileSync(process.execPath, [tsc, ...opts, ...args], { cwd: consumer, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  } catch (error) {
    if (!allowErrors || error.status !== 2) throw error;
    return error.stdout;
  }
};
const hash = createHash("sha256");
for (const file of readdirSync(dist).filter(file => file.endsWith(".d.ts")).sort()) hash.update(file).update(readFileSync(join(dist, file)));
const meta = {
  revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  node: process.version, typescript: ts.version,
  pnpm: execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim(),
  platform: process.platform, architecture: process.arch, declarationSHA256: hash.digest("hex"),
  package: packed.name, version: packed.version, runs: 5, workloads: { main, legacy }, work,
};
writeFileSync(join(out, "metadata.json"), JSON.stringify(meta, null, 2) + "\n");
for (const [name, roots] of Object.entries(meta.workloads)) {
  for (let i = 1; i <= meta.runs; i++) {
    const text = run(["--noEmit", "--extendedDiagnostics", ...roots]);
    const prefix = name === "main" ? "" : `${name}-`;
    writeFileSync(join(out, `${prefix}run-${i}.txt`), text);
    console.log(`${name} measurement ${i}: ${text.match(/Check time:.*$/m)?.[0]}`);
  }
}
run(["--declaration", "--emitDeclarationOnly", "--outDir", "dist", ...main]);
writeFileSync(join(out, "deep.d.ts.txt"), readFileSync(join(consumer, "dist/deep.d.ts")));
run(["--declaration", "--emitDeclarationOnly", "--outDir", "contract-output", "functional-contracts.ts"]);
writeFileSync(join(out, "contracts.d.ts.txt"), readFileSync(join(consumer, "contract-output/functional-contracts.d.ts")));
writeFileSync(join(out, "downstream.txt"), run(["--noEmit", "downstream.ts", "deep-downstream.ts", "functional-legacy-client.ts"]));
const invalidPrograms = {
  "invalid.ts": [[7, 2684], [9, 2684], [10, 2345], [11, 2345], [12, 2769],
    [13, 2322], [14, 2322], [15, 2339], [17, 2540]],
  "modules-invalid.ts": [[1, 2305], [2, 2724], [3, 2307], [4, 2307], [5, 2307], [6, 2307]],
  "assessment-invalid.ts": [[3, 2305], [3, 2305], [3, 2305], [6, 18046], [8, 2345]],
  "functional-contracts-invalid.ts": [[4, 2345], [5, 2345], [6, 2345]],
};
for (const [file, expected] of Object.entries(invalidPrograms)) {
  const text = run(["--noEmit", file], true);
  const actual = [...text.matchAll(/^.+?\((\d+),\d+\): error TS(\d+):/gm)]
    .map(match => [Number(match[1]), Number(match[2])]);
  assert.deepEqual(actual, expected, `Unexpected diagnostic locations/codes in ${file}`);
  writeFileSync(join(out, `${file}.txt`), text);
}
run(["--noEmit", "--generateCpuProfile", join(out, "cpu.cpuprofile"), ...main]);
run(["--noEmit", "--generateTrace", join(out, "trace"), ...main]);
run(["--noEmit", "--generateCpuProfile", join(out, "legacy-cpu.cpuprofile"), ...legacy]);
run(["--noEmit", "--generateTrace", join(out, "legacy-trace"), ...legacy]);

const probe = join(consumer, "probe.ts");
const source = `import {createQueryable, WHERE, MAP} from "@ilokesto/queryable";
import {pipe, where, map, values} from "@ilokesto/queryable/operators";
const q = createQueryable<string | number>({a:"a", b:2});
q[WHERE](value => typeof value === "string")[MAP](narrowed => narrowed./*symbol*/length);
pipe(q, where(value => typeof value === "string"), map(untyped => untyped./*functional*/length), values);`;
writeFileSync(probe, source);
const options = {
  strict: true, module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ES2022, types: [],
};
const service = ts.createLanguageService({
  getCompilationSettings: () => options,
  getScriptFileNames: () => [probe],
  getScriptVersion: () => "0",
  getScriptSnapshot: file => {
    const text = ts.sys.readFile(file);
    return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
  },
  getCurrentDirectory: () => consumer,
  getDefaultLibFileName: ts.getDefaultLibFilePath,
  ...ts.sys,
});
const completions = {};
for (const marker of ["symbol", "functional"]) {
  const position = source.indexOf(`/*${marker}*/`);
  completions[marker] = service.getCompletionsAtPosition(probe, position, {})?.entries.map(entry => entry.name) ?? [];
}
writeFileSync(join(out, "autocomplete.json"), JSON.stringify(completions, null, 2) + "\n");
console.log(`Artifacts: ${out}; temporary packed consumer: ${work}`);
