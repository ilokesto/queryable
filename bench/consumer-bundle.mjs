import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build, version } from "esbuild";
import { packRelease } from "../scripts/release-verify.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const [dist, output] = process.argv.slice(2);
assert.ok(dist && output, "node bench/consumer-bundle.mjs DIST OUTPUT");
const scratch = await mkdtemp(join(os.tmpdir(), "queryable-bundle-"));
const producer = join(scratch, "producer");
const consumer = join(scratch, "consumer");
const artifacts = join(scratch, "artifacts");
const installed = join(consumer, "node_modules", "@ilokesto", "queryable");
const settings = {
  bundle: true, minify: true, treeShaking: true, platform: "browser",
  format: "esm", target: "es2023", legalComments: "none", write: false, metafile: true,
};
const pkg = "@ilokesto/queryable";
const ops = `${pkg}/operators`;
const symbols = `${pkg}/symbols`;
const fixtures = [
  { name: "constructor", source: `import {createQueryable} from "${pkg}"; export const run=()=>Object.keys(createQueryable({a:1,b:2}));`, expected: ["a", "b"] },
  { name: "symbol-chain-root", source: `import {createQueryable,WHERE,MAP,VALUES} from "${pkg}"; export const run=()=>createQueryable({a:1,b:2,c:3})[WHERE](v=>v>1)[MAP](v=>v*2)[VALUES]();`, expected: [4, 6] },
  { name: "symbol-chain-subpath", source: `import {createQueryable} from "${pkg}"; import {WHERE,MAP,VALUES} from "${symbols}"; export const run=()=>createQueryable({a:1,b:2,c:3})[WHERE](v=>v>1)[MAP](v=>v*2)[VALUES]();`, expected: [4, 6] },
  { name: "factory-chain", source: `import {createQuerySequence,MAP,VALUES} from "${pkg}"; export const run=()=>createQuerySequence(()=>[["a",1],["b",2]])[MAP](v=>v+1)[VALUES]();`, expected: [2, 3] },
  ...[pkg, ops].flatMap(entry => [
    { name: `data-last-${entry === pkg ? "root" : "subpath"}`, source: `import {createQueryable} from "${pkg}"; import {pipe,lazy,where,map,values} from "${entry}"; export const run=()=>pipe(createQueryable({a:1,b:2,c:3}),lazy,where(v=>v>1),map(v=>v*2),values);`, expected: [4, 6] },
    { name: `data-first-${entry === pkg ? "root" : "subpath"}`, source: `import {createQueryable} from "${pkg}"; import {pipe,lazy,whereQuery,mapQuery,values} from "${entry}"; export const run=()=>pipe(createQueryable({a:1,b:2,c:3}),lazy,q=>whereQuery(q,v=>v>1),q=>mapQuery(q,v=>v*2),values);`, expected: [4, 6] },
    { name: `adapter-${entry === pkg ? "root" : "subpath"}`, source: `import {values} from "${entry}"; export const run=values;`, expected: [1, 2], provider: true },
  ]),
  { name: "async-root", source: `import {createAsyncQuerySequence,MAP,VALUES} from "${pkg}"; export const run=()=>createAsyncQuerySequence(()=>[["a",1],["b",2]])[MAP](v=>v*2)[VALUES]();`, expected: [2, 4] },
  { name: "async-symbol-subpath", source: `import {createAsyncQuerySequence} from "${pkg}"; import {MAP,VALUES} from "${symbols}"; export const run=()=>createAsyncQuerySequence(()=>[["a",1],["b",2]])[MAP](v=>v*2)[VALUES]();`, expected: [2, 4] },
  { name: "streams-only", source: `import {fromReadableStream} from "${pkg}/streams"; import {MAP,VALUES} from "${symbols}"; export const run=()=>fromReadableStream(()=>new ReadableStream({start(c){c.enqueue(1);c.enqueue(2);c.close()}}))[MAP](v=>v*2)[VALUES]();`, expected: [2, 4] },
  { name: "sync-async-combined", source: `import {createQueryable,createAsyncQuerySequence,MAP,VALUES} from "${pkg}"; export const run=async()=>[createQueryable({a:1})[MAP](v=>v*2)[VALUES](),await createAsyncQuerySequence(()=>[["b",2]])[MAP](v=>v*2)[VALUES]()];`, expected: [[2], [4]] },
  { name: "shape-only", source: `import {createShapeQueryable,VALUES} from "${pkg}"; export const run=()=>createShapeQueryable({a:1,b:2},["b"])[VALUES]();`, expected: [2] },
  { name: "symbols-root", source: `import {MAP,VALUES} from "${pkg}"; export const run=()=>[MAP.description,VALUES.description];`, expected: ["map", "values"] },
  { name: "symbols-subpath", source: `import {MAP,VALUES} from "${symbols}"; export const run=()=>[MAP.description,VALUES.description];`, expected: ["map", "values"] },
];
const results = [];
try {
  await mkdir(producer, { recursive: true });
  await mkdir(artifacts, { recursive: true });
  await mkdir(installed, { recursive: true });
  await cp(join(root, "package.json"), join(producer, "package.json"));
  await cp(resolve(dist), join(producer, "dist"), { recursive: true });
  const packed = await packRelease(producer, artifacts);
  execFileSync("tar", ["-xzf", join(artifacts, packed.file), "--strip-components=1", "-C", installed]);
  assert.deepEqual(packed.manifest.dependencies ?? {}, {});
  const importModule = bytes => import(`data:text/javascript;base64,${Buffer.from(bytes).toString("base64")}`);
  const buildFixture = (source, name) => build({
    ...settings, absWorkingDir: consumer,
    stdin: { contents: source, resolveDir: consumer, sourcefile: `${name}.mjs` },
  });
  for (const f of fixtures) {
    const samples = [];
    let includedInputs, importGraph;
    for (let i = 0; i < 3; i++) {
      const built = await buildFixture(f.source, f.name);
      assert.equal(built.outputFiles.length, 1);
      assert.deepEqual(built.warnings, []);
      const bytes = built.outputFiles[0].contents;
      samples.push({ minifiedBytes: bytes.byteLength, gzipBytes: gzipSync(bytes, { level: 9 }).byteLength });
      if (i === 0) {
        includedInputs = Object.entries(Object.values(built.metafile.outputs)[0].inputs)
          .filter(([, info]) => info.bytesInOutput > 0)
          .map(([path, info]) => ({ path, bytesInOutput: info.bytesInOutput }));
        importGraph = Object.entries(built.metafile.inputs).map(([path, info]) => ({ path, sourceBytes: info.bytes, imports: info.imports }));
        try {
          if (f.provider) {
            // Validate the adapter with the provider bundled into the same graph;
            // the measured adapter intentionally excludes provider costs.
            const validation = await buildFixture(`${f.source}\nimport {createQueryable} from "${pkg}"; export const test=()=>run(createQueryable({a:1,b:2}));`, `${f.name}-validation`);
            assert.deepEqual(await (await importModule(validation.outputFiles[0].contents)).test(), f.expected);
          } else {
            assert.deepEqual(await (await importModule(bytes)).run(), f.expected);
          }
        } catch (error) {
          throw new Error(`Bundled fixture ${f.name}: ${String(error)}`);
        }
      }
    }
    assert.deepEqual(samples[0], samples[1]);
    assert.deepEqual(samples[1], samples[2]);
    results.push({ name: f.name, source: f.source, validated: true, excludesProvider: Boolean(f.provider), samples, includedInputs, importGraph });
  }
  await writeFile(output, JSON.stringify({
    node: process.version, esbuild: version, platform: process.platform, arch: process.arch,
    version: packed.manifest.version, packSha256: packed.packSha256,
    dist, settings, results,
  }, null, 2) + "\n");
  console.log(`BUNDLE_MEASURED ${output}`);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
