import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import ts from "typescript";

assert.ok(process.argv[2], "Supply the packed consumer directory emitted by run.mjs");
const consumer = resolve(process.argv[2]);
const probe = resolve(consumer, "inference-trial.ts");
const prelude = `
import { createQueryable, pipe, where, map, values } from "@ilokesto/queryable";
import type { Queryable, QuerySequence } from "@ilokesto/queryable";
const q = createQueryable<string | number>({ a: "a", b: 2 });
type Mapped<Q,U> = Q extends Record<string,unknown>
  ? Q extends Queryable<unknown> ? Queryable<U> : QuerySequence<U>
  : QuerySequence<U>;
type Equal<A,B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
declare function check<T extends true>(): void;
declare const union: Queryable<number> | QuerySequence<number>;
declare const indexed: QuerySequence<number> & Record<string,unknown>;
`;
const generic = "<Q extends QuerySequence<T>>(query: Q): Mapped<Q,U>;";
const record = "(query: Queryable<T>): Queryable<U>;";
const sequence = "(query: QuerySequence<T>): QuerySequence<U>;";
const declarations = `
declare function trialWhere<T,S extends T>(predicate: (value: T, key: string) => value is S): Transform<T,S>;
declare function trialMap<T,U>(mapper: (value: T, key: string) => U): Transform<T,U>;
`;
const results = (whereName, mapName) => `
const inferred = pipe(q, ${whereName}(animal => typeof animal === "string"), ${mapName}(animal => animal.length), values);
const directUnion = ${mapName}((n: number) => String(n))(union);
const pipedUnion = pipe(union, ${mapName}((n: number) => String(n)));
const indexedResult = ${mapName}((n: number) => String(n))(indexed);
const recordResult = pipe(q, ${whereName}((value: string | number) => typeof value === "string"), ${mapName}((value: string) => value.length));
check<Equal<typeof inferred, number[]>>();
check<Equal<typeof directUnion, Queryable<string> | QuerySequence<string>>>();
check<Equal<typeof pipedUnion, Queryable<string> | QuerySequence<string>>>();
check<Equal<typeof indexedResult, QuerySequence<string>>>();
check<Equal<typeof recordResult, Queryable<number>>>();
`;
const transformTrial = signatures => `interface Transform<T,U> { ${signatures.join(" ")} }${declarations}${results("trialWhere", "trialMap")}`;
const pipeTrial = signature => `
interface Transform<T,U> { ${generic} }
${signature}
const inferred = trialPipe(q, where(animal => typeof animal === "string"), map(animal => animal.length), values);
check<Equal<typeof inferred, number[]>>();
`;
const trials = {
  current: results("where", "map"),
  concreteOverloads: transformTrial([record, sequence]),
  genericFirst: transformTrial([generic, record, sequence]),
  genericLast: transformTrial([record, sequence, generic]),
  concreteRecordAfter: transformTrial([generic, record]),
  concreteRecordFirst: transformTrial([record, generic]),
  concreteSequenceAfter: transformTrial([generic, sequence]),
  concreteSequenceFirst: transformTrial([sequence, generic]),
  intersection: transformTrial(["<Q extends QuerySequence<T>>(query: Q & QuerySequence<T>): Mapped<Q,U>;"]),
  typedPipe: pipeTrial("declare function trialPipe<T,B,C,U,Q extends QuerySequence<T>>(input: Q & QuerySequence<T>, ab: Transform<T,B>, bc: Transform<B,C>, cd: (q: Mapped<Q,C>) => U): U;"),
  projectedPipe: pipeTrial("declare function trialPipe<T,B,C,U,Q extends QuerySequence<T>>(input: Q & QuerySequence<T>, ab: (q: Q) => Mapped<Q,B>, bc: (q: Mapped<Q,B>) => Mapped<Q,C>, cd: (q: Mapped<Q,C>) => U): U;"),
  specializedPipe: pipeTrial(`
declare function trialPipe<T,B,C,U>(input: Queryable<T>, ab: Transform<T,B>, bc: Transform<B,C>, cd: (q: Queryable<C>) => U): U;
declare function trialPipe<T,B,C,U>(input: QuerySequence<T>, ab: Transform<T,B>, bc: Transform<B,C>, cd: (q: QuerySequence<C>) => U): U;
`),
};

function inspect(source) {
  const options = {
    strict: true, noEmit: true, target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, types: [],
    noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, verbatimModuleSyntax: true,
  };
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  host.getSourceFile = (file, version, ...rest) => file === probe
    ? ts.createSourceFile(file, source, version, true) : getSourceFile(file, version, ...rest);
  host.fileExists = file => file === probe || fileExists(file);
  host.readFile = file => file === probe ? source : readFile(file);
  const program = ts.createProgram([probe], options, host);
  const checker = program.getTypeChecker();
  const file = program.getSourceFile(probe);
  const types = {};
  const observedNames = ["inferred", "directUnion", "pipedUnion", "indexedResult", "recordResult"];
  for (const statement of file.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const name = declaration.name.getText();
        if (observedNames.includes(name)) {
          types[name] = checker.typeToString(checker.getTypeAtLocation(declaration.name));
        }
      }
    }
  }
  return {
    types,
    diagnostics: ts.getPreEmitDiagnostics(program).map(diagnostic => ({
      code: diagnostic.code,
      expression: diagnostic.file?.text.slice(diagnostic.start, diagnostic.start + diagnostic.length),
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
    })),
  };
}

const report = {
  node: process.version, typescript: ts.version,
  methodology: "Virtual compile-only candidate signatures; runtime and published declarations are unchanged. Equality checks expose incorrect record/sequence mode or union inference. Error text is observational, not a pinned test.",
  trials: Object.entries(trials).map(([name, body]) => ({ name, ...inspect(prelude + body) })),
};
const json = `${JSON.stringify(report, null, 2)}\n`;
if (process.argv[3]) {
  await writeFile(process.argv[3], json);
} else {
  process.stdout.write(json);
}
