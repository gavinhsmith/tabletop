# tabletop

A TypeScript library for querying databases using JavaScript array methods (`filter`, `map`, `find`, etc.) through a pluggable driver abstraction.

## Architecture

### Core concept
`ArrayDB<T>` wraps any `Driver<T>`. `filter`, `find`, and `count` accept either a JS predicate function or a structured `Filter<T>` expression. When a `Filter` is passed and the driver implements the corresponding pushdown method, the condition is pushed down to the database. All other methods (`map`, `forEach`, `some`, `every`, `reduce`, `findIndex`) always use `fetchAll()`.

### Filter expressions (`src/filter.ts`)
`Filter<T>` is a Prisma-style object filter. Field operators: `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `in`, `notIn`, `like`, `isNull`, `isNotNull`. Logical combinators: `AND`, `OR`, `NOT`. Scalar shorthand (`{ name: 'Alice' }`) means equality.

`matchesFilter(row, filter)` is the pure JS evaluator used as fallback when no driver pushdown is available.

### Driver interface (`src/driver.ts`)
```ts
interface Driver<T extends Row> {
  fetchAll(): T[];                                    // required
  fetchWhere?(filter: Filter<T>): T[];               // optional pushdown
  findWhere?(filter: Filter<T>): T | undefined;      // optional pushdown (LIMIT 1)
  countWhere?(filter: Filter<T>): number;            // optional pushdown (COUNT(*))
  insert?(row: T): void;                             // optional
  delete?(predicate): number;                        // optional
  update?(predicate, patch): number;                 // optional
  close(): void;                                     // required
}
```
Only `fetchAll` and `close` are required. Read-only drivers can omit write methods. Pushdown methods are optional — `ArrayDB` falls back to `fetchAll()` + `matchesFilter` when absent.

### Three-tier dispatch
- **`filter(Filter)`**: `fetchWhere` → `fetchAll + matchesFilter`
- **`find(Filter)`**: `findWhere` → `fetchWhere[0]` → `fetchAll + matchesFilter`
- **`count(Filter)`**: `countWhere` → `fetchWhere.length` → `fetchAll + matchesFilter`

### ArrayDB methods (`src/arraydb.ts`)
`filter`, `find`, `findIndex`, `map`, `forEach`, `some`, `every`, `reduce`, `count`, `close`

### SQLite driver (`src/sqlite/driver.ts`)
- Accepts a **pre-opened `better-sqlite3` `Database` instance** + table name
- `import type { Database } from 'better-sqlite3'` is erased at emit — no runtime dependency on better-sqlite3 in the compiled JS
- Write methods use `rowid AS __rowid` internally to identify rows for DELETE/UPDATE
- Implements `fetchWhere`, `findWhere`, `countWhere` via `buildWhereClause` (`src/sqlite/where.ts`)
- Users install `better-sqlite3` themselves; it is an optional peer dependency

### SQL WHERE builder (`src/sqlite/where.ts`)
`buildWhereClause<T>(filter)` translates a `Filter<T>` into `{ sql, params }`. Column names are always double-quoted. Empty filter → `1=1`. `in: []` → `0=1`; `notIn: []` → `1=1`.

## Project Structure

```
src/
  index.ts          ← exports: ArrayDB, Driver, Row, Filter, FieldFilter
  arraydb.ts        ← ArrayDB<T> class
  driver.ts         ← Driver<T> interface, Row type
  filter.ts         ← Filter<T>, FieldFilter<V>, matchesFilter()
  sqlite/
    index.ts        ← exports: SQLiteDriver
    driver.ts       ← SQLiteDriver<T> class
    where.ts        ← buildWhereClause()

test/
  arraydb.spec.ts   ← unit tests (MockDriver + MockDriverWithPushdown, no DB)
  filter.spec.ts    ← unit tests for matchesFilter and buildWhereClause
  sqlite.spec.ts    ← integration tests (in-memory SQLite)
```

## Package Exports

| Import path     | Entry point              |
|-----------------|--------------------------|
| `tabletop`       | `dist/index.{cjs,mjs}`   |
| `tabletop/sqlite`| `dist/sqlite/index.{cjs,mjs}` |

## Adding a New Driver

1. Create `src/<name>/driver.ts` implementing `Driver<T>`
2. Create `src/<name>/index.ts` barrel export
3. Add a JS + DTS Rollup entry in `rollup.config.mjs` (externalize any peer dep in the DTS pass)
4. Add `"./<name>"` to `exports` in `package.json`
5. Declare the DB package as an optional peer dependency
6. Add `"<package>": { "built": true }` to `dependenciesMeta` if it has a native addon
7. Write integration tests in `test/<name>.spec.ts`

## Tooling

| Command           | Purpose                        |
|-------------------|--------------------------------|
| `yarn test`       | node:test + tsx                |
| `yarn test:watch` | watch mode                     |
| `yarn build`      | Rollup → dist/ (CJS + ESM + DTS) |
| `yarn lint`       | ESLint                         |
| `yarn format`     | Prettier                       |
| `yarn docs`       | TypeDoc → docs/                |
| `yarn clean`      | rm -rf dist docs               |

## Key Config Notes

- **Yarn 4 PnP** — run tools via `yarn <cmd>`, not `npx`
- **`verbatimModuleSyntax: true`** — use `import type` for type-only imports
- **`moduleResolution: bundler`** — relative imports need `.js` extension
- **`dependenciesMeta`** in `package.json` — required to enable build scripts for native addons (e.g. `better-sqlite3`) under Yarn PnP
- **Test runner**: `node --import tsx --test 'test/**/*.spec.ts'`
