import assert from "node:assert/strict";
import lodash from "lodash";
import * as R from "remeda";
import {
  createQueryable, createQuerySequence, ENTRIES, LAZY, LIMIT, MAP, VALUES, WHERE,
} from "../dist/index.js";

export const implementations = [
  "native-array", "native-loop", "remeda", "lodash", "queryable-lazy", "queryable-eager",
];

export function comparisonCases(sizes) {
  return sizes.flatMap(rows => ["record", "array"].flatMap(input =>
    ["short", "long"].flatMap(depth => ["full", "prefix"].flatMap(consumption =>
      ["prepared", "end-to-end"].flatMap(boundary =>
        implementations.filter(name => input === "record" || name !== "queryable-eager")
          .map(implementation => ({ rows, input, depth, consumption, boundary, output: "values", implementation })),
      ),
    )),
  )).concat(sizes.flatMap(rows => ["prepared", "end-to-end"].flatMap(boundary =>
    implementations.map(implementation => ({
      rows, input: "record", depth: "short", consumption: "full", boundary,
      output: "entries", implementation,
    })),
  )));
}

function makeInput({ rows, input }) {
  const values = Array.from({ length: rows }, (_, value) => value);
  return input === "array" ? values
    : Object.fromEntries(values.map(value => [`row${value}`, value]));
}

function makeStages({ depth, output }) {
  const stages = output === "entries" ? [
    { kind: "filter", call: (value, key) => value % 10 >= 5 && key.startsWith("row") },
    { kind: "map", call: (value, key) => value * 2 + key.length },
  ] : [
    { kind: "filter", call: value => value % 10 >= 5 },
    { kind: "map", call: value => value * 2 },
  ];
  if (depth === "long") {
    stages.push(
      { kind: "filter", call: value => value % 3 !== 0 },
      { kind: "map", call: value => value + 1 },
      { kind: "filter", call: value => value % 5 !== 0 },
      { kind: "map", call: value => value * 2 },
    );
  }
  return stages;
}

// Result oracle does not call the implementations under comparison.
function oracle(input, stages, experiment) {
  let entries = Object.entries(input);
  for (const stage of stages) {
    entries = stage.kind === "filter"
      ? entries.filter(([key, value]) => stage.call(value, key))
      : entries.map(([key, value]) => [key, stage.call(value, key)]);
  }
  if (experiment.consumption === "prefix") {
    entries = entries.slice(0, 5);
  }
  return experiment.output === "entries" ? entries : entries.map(([, value]) => value);
}

function prepare(input, experiment) {
  const { implementation, output } = experiment;
  if (implementation === "queryable-eager" || implementation === "queryable-lazy") {
    return Array.isArray(input)
      ? createQuerySequence(function* () {
        for (const [index, value] of input.entries()) {
          yield [String(index), value];
        }
      })
      : createQueryable(input);
  }
  if (implementation === "native-loop") {
    return input;
  }
  return output === "entries" ? Object.entries(input) : Array.isArray(input) ? input : Object.values(input);
}

function nativeProjection(stages) {
  const [firstFilter, firstMap, secondFilter, secondMap, thirdFilter, thirdMap] = stages.map(stage => stage.call);
  if (stages.length === 2) {
    return (value, key) => firstFilter(value, key) ? firstMap(value, key) : undefined;
  }
  // These deterministic numeric projections never return undefined; it marks a rejected row.
  return (value, key) => {
    if (!firstFilter(value, key)) {
      return undefined;
    }
    const first = firstMap(value, key);
    if (!secondFilter(first, key)) {
      return undefined;
    }
    const second = secondMap(first, key);
    return thirdFilter(second, key) ? thirdMap(second, key) : undefined;
  };
}

function runNativeLoop(input, project, experiment) {
  const keyed = experiment.output === "entries";
  const prefix = experiment.consumption === "prefix";
  const result = [];
  if (Array.isArray(input)) {
    for (const row of input) {
      const value = project(row);
      if (value !== undefined) {
        result.push(value);
        if (prefix && result.length === 5) {
          break;
        }
      }
    }
    return result;
  }
  for (const key in input) {
    if (!Object.hasOwn(input, key)) {
      continue;
    }
    const value = project(input[key], keyed ? key : undefined);
    if (value !== undefined) {
      result.push(keyed ? [key, value] : value);
      if (prefix && result.length === 5) {
        break;
      }
    }
  }
  return result;
}

function arrayStages(stages, keyed) {
  return stages.map(({ kind, call }) => ({
    kind,
    call: keyed
      ? kind === "filter" ? entry => call(entry[1], entry[0])
        : entry => [entry[0], call(entry[1], entry[0])]
      : value => call(value),
  }));
}

function execute(source, stages, experiment) {
  const { implementation, output, consumption } = experiment;
  const prefix = consumption === "prefix";
  const keyed = output === "entries";
  if (implementation === "queryable-eager" || implementation === "queryable-lazy") {
    let query = implementation === "queryable-lazy" ? source[LAZY]() : source;
    for (const { kind, call } of stages) {
      query = kind === "filter"
        ? query[WHERE](call)
        : query[MAP](call);
    }
    if (prefix) {
      query = query[LIMIT](5);
    }
    return keyed ? query[ENTRIES]() : query[VALUES]();
  }
  if (implementation === "native-array") {
    let values = source;
    for (const { kind, call } of stages) {
      values = kind === "filter" ? values.filter(call) : values.map(call);
    }
    return prefix ? values.slice(0, 5) : values;
  }
  if (implementation === "remeda") {
    const operations = stages.map(({ kind, call }) => kind === "filter" ? R.filter(call) : R.map(call));
    return R.pipe(source, ...operations, ...(prefix ? [R.take(5)] : []));
  }
  assert.equal(implementation, "lodash");
  let chain = lodash.chain(source);
  for (const { kind, call } of stages) {
    chain = kind === "filter" ? chain.filter(call) : chain.map(call);
  }
  return (prefix ? chain.take(5) : chain).value();
}

export function makeComparison(experiment) {
  const input = makeInput(experiment);
  const stages = makeStages(experiment);
  const expected = oracle(input, stages, experiment);
  const prepared = experiment.boundary === "prepared" ? prepare(input, experiment) : undefined;
  const keyed = experiment.output === "entries";
  const source = () => prepared ?? prepare(input, experiment);
  const makeRun = operations => {
    if (experiment.implementation === "native-loop") {
      const project = nativeProjection(operations);
      return () => runNativeLoop(source(), project, experiment);
    }
    const steps = experiment.implementation.startsWith("queryable")
      ? operations.map(({ kind, call }) => ({ kind, call: keyed ? call : value => call(value) }))
      : arrayStages(operations, keyed);
    return () => execute(source(), steps, experiment);
  };
  const run = makeRun(stages);

  // Untimed probe: verify value/entry equality, callback counts and callback order.
  const counts = stages.map(() => 0);
  const trace = [];
  const instrumented = stages.map((stage, index) => ({
    kind: stage.kind,
    call(value, key) {
      counts[index]++;
      trace.push(`${index}:${value}:${key ?? ""}`);
      return stage.call(value, key);
    },
  }));
  assert.deepEqual(makeRun(instrumented)(), expected);
  assert.deepEqual(run(), expected);
  return { run, expected, counts, trace };
}

export const libraryVersions = { lodash: lodash.VERSION };
