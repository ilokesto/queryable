# @ilokesto/queryable

Run `pnpm check` for the CI quality gate (typecheck, then the full test suite).
Use `pnpm test:watch` for unit-test development.

Public npm release target based on shared Symbol-keyed prototype methods.
This is a standalone repository. Do not use monorepo filters or refer to
sibling checkout paths.

- Keep the current package version and public npm access. Consumer-facing changes require a
  root Changeset; release-automation setup alone does not bump the version.
- Keep runtime dependencies empty and preserve shared methods across query chains.
- Follow [JSDOC.md](./JSDOC.md) for English semantic documentation of every
  runtime export and own public operator, including Symbol-keyed shared methods.
  Keep useful field documentation on type-only declarations and retain comments
  in emitted declarations. `pnpm lint:jsdoc` is part of `pnpm test:tooling`.
- `PICK` selects record keys, not fields within each value; `SELECT` was removed.
- Records use native object ordering; `SORT` returns a sequence preserving comparator order.
- `LAZY` is a live, repeatable view without memoization. Terminal calls execute pending work.
- Groups materialize eagerly; sorting, sequence PICK, and finite negative LIMIT need buffering.
- Keep benchmarks separate from correctness tests; never assert timing or heap thresholds.
- Maintain installation, basic usage, and limitations in `README.md` and
  `README.ko.md`. Keep executable consumer examples under `tests/fixtures/consumer`.
- There is no official documentation website. Do not add sibling workspace
  dependencies or documentation deployment.
- Run from this repository with Node 24 (`.nvmrc`) and the pnpm version pinned in `package.json`:
  `pnpm install --frozen-lockfile`, `pnpm typecheck`, and `pnpm test`.
- `pnpm test` builds and runs `test:unit`, `test:types`, and `test:tooling` once.
  Runtime tests live under `tests/unit`; test compiler settings are in `tests/tsconfig.json`.
- `pnpm release:verify --sha <full-SHA>` is read-only. Main merges maintain a
  Changesets release PR; merging it publishes only the exact successful Verify
  artifact through GitHub Actions. Never publish locally.
- `NPM_TOKEN` may come from the ilokesto organization Actions secret with access
  granted to this repository. Do not override it with a different repository or
  Production environment secret.
- Preserve archived Git refs, source manifest, existing public API, version, and all
  original tests. No persistence or unrelated runtime API changes.

## Additive roadmap contracts

- Explicitly authorized roadmap work may add public APIs; the existing public
  API and all original tests remain compatibility requirements. The restriction
  above still excludes unrelated runtime API changes and persistence.
- New APIs must use shared Symbol-keyed methods with zero runtime dependencies.
  Specify empty-input behavior, distinguish stored `undefined` from absence,
  preserve special keys as data and stable ties, and document callback arguments
  and execution order. Existing callbacks receive `(value, originalKey)`,
  comparators receive `(leftValue, rightValue)`, and reducers receive
  `(accumulator, value, originalKey)`.
- Existing empty terminals return `0` for COUNT, `undefined` for FIRST/FIND,
  `false` for SOME, fresh empty containers for VALUES/ENTRIES/TO_OBJECT, and the
  initial accumulator for REDUCE, without invoking callbacks. PICK ignores absent
  and duplicate keys but retains stored `undefined`; SORT preserves ties.
- Contract-foundation work adds tests and policy only, not runtime APIs. Protect
  eager, ordered, and lazy composition, callback order and thrown-value identity,
  buffering boundaries, opaque values, and independent repeat/reentrant consumption
  through public methods rather than private implementation details.
- Use deterministic bounded cases and native-operation differential oracles.
  Test/policy-only work uses an empty Changeset and does not bump the package version.
