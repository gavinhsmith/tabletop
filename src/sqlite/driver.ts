import type { Database } from 'better-sqlite3';
import type { Driver, Row } from '../driver.js';
import type { Filter } from '../filter.js';
import { buildWhereClause } from './where.js';

/**
 * Internal row shape used during write operations.
 * SQLite's implicit `rowid` is aliased to `__rowid` to avoid
 * colliding with any user-defined column named `rowid`.
 */
type WithRowId<T> = T & { __rowid: number };

/**
 * Strips `__rowid` from a row returned by the internal `SELECT rowid AS __rowid, *`
 * query before passing it to a user-supplied predicate.
 */
function stripRowId<T extends Row>(row: WithRowId<T>): T {
  return Object.fromEntries(
    Object.entries(row as Record<string, unknown>).filter(([k]) => k !== '__rowid')
  ) as T;
}

/**
 * A {@link Driver} implementation backed by a SQLite database via
 * [`better-sqlite3`](https://github.com/WiseLibs/better-sqlite3).
 *
 * **Installation:** `better-sqlite3` is an optional peer dependency.
 * Install it separately before using this driver:
 * ```sh
 * npm install better-sqlite3
 * # or
 * yarn add better-sqlite3
 * ```
 *
 * **Usage:**
 * ```ts
 * import Database from 'better-sqlite3';
 * import { SQLiteDriver } from 'tabletop/sqlite';
 * import { ArrayDB } from 'tabletop';
 *
 * type User = { id: number; name: string; age: number };
 *
 * const raw = new Database('app.db');
 * const driver = new SQLiteDriver<User>(raw, 'users');
 * const db = new ArrayDB(driver);
 *
 * const adults = db.filter(u => u.age >= 18);
 * ```
 *
 * **Write operations** (`insert`, `delete`, `update`) use SQLite's implicit
 * `rowid` to identify rows after JavaScript-side predicate evaluation. They
 * are correct but perform full-table reads — suitable for the proof-of-concept
 * but not for large tables without further optimisation.
 *
 * @typeParam T - The row shape of the target table.
 */
export class SQLiteDriver<T extends Row> implements Driver<T> {
  /**
   * @param db    - An already-open `better-sqlite3` `Database` instance.
   * @param table - The name of the table this driver targets.
   */
  constructor(
    private readonly db: Database,
    private readonly table: string
  ) {}

  /**
   * Executes `SELECT * FROM <table>` and returns all rows.
   *
   * @returns Every row in the table as a plain JavaScript object.
   */
  fetchAll(): T[] {
    return this.db.prepare(`SELECT * FROM "${this.table}"`).all() as T[];
  }

  /**
   * Inserts a single row using named parameters derived from the row's keys.
   *
   * @param row - The row to insert. All columns must be present.
   */
  insert(row: T): void {
    const keys = Object.keys(row as Record<string, unknown>);
    const cols = keys.map((k) => `"${k}"`).join(', ');
    const vals = keys.map((k) => `@${k}`).join(', ');
    this.db
      .prepare(`INSERT INTO "${this.table}" (${cols}) VALUES (${vals})`)
      .run(row as Record<string, unknown>);
  }

  /**
   * Deletes all rows for which `predicate` returns `true`.
   *
   * Internally fetches all rows with their `rowid`, evaluates the predicate
   * in JavaScript, then issues a single `DELETE … WHERE rowid IN (…)`.
   *
   * @param predicate - Receives each row (without `rowid`); return `true` to delete it.
   * @returns The number of rows deleted.
   */
  delete(predicate: (row: T) => boolean): number {
    const rows = this.db
      .prepare(`SELECT rowid AS __rowid, * FROM "${this.table}"`)
      .all() as WithRowId<T>[];

    const matched = rows.filter((row) => predicate(stripRowId(row)));
    if (matched.length === 0) return 0;

    const ids = matched.map((r) => r.__rowid);
    this.db
      .prepare(`DELETE FROM "${this.table}" WHERE rowid IN (${ids.map(() => '?').join(', ')})`)
      .run(...ids);

    return matched.length;
  }

  /**
   * Applies `patch` to every row for which `predicate` returns `true`.
   *
   * Internally fetches all rows with their `rowid`, evaluates the predicate
   * in JavaScript, then issues individual `UPDATE … WHERE rowid = ?` statements
   * for each matched row.
   *
   * @param predicate - Receives each row (without `rowid`); return `true` to update it.
   * @param patch     - Partial set of columns to overwrite.
   * @returns The number of rows updated.
   */
  update(predicate: (row: T) => boolean, patch: Partial<T>): number {
    const rows = this.db
      .prepare(`SELECT rowid AS __rowid, * FROM "${this.table}"`)
      .all() as WithRowId<T>[];

    const matched = rows.filter((row) => predicate(stripRowId(row)));
    if (matched.length === 0) return 0;

    const patchKeys = Object.keys(patch as Record<string, unknown>);
    const setClause = patchKeys.map((k) => `"${k}" = @${k}`).join(', ');
    const stmt = this.db.prepare(
      `UPDATE "${this.table}" SET ${setClause} WHERE rowid = @__rowid`
    );

    for (const row of matched) {
      stmt.run({ ...patch, __rowid: row.__rowid } as Record<string, unknown>);
    }

    return matched.length;
  }

  /**
   * Returns all rows matching `filter` using a parameterized SQL `WHERE` clause.
   *
   * @param filter - A structured filter expression translated to a parameterized SQL `WHERE` clause.
   * @returns Every matching row as a plain JavaScript object.
   */
  fetchWhere(filter: Filter<T>): T[] {
    const { sql, params } = buildWhereClause(filter);
    return this.db.prepare(`SELECT * FROM "${this.table}" WHERE ${sql}`).all(...params) as T[];
  }

  /**
   * Returns the first row matching `filter`, or `undefined` if none match.
   * Issues a `LIMIT 1` query for efficiency.
   *
   * @param filter - A structured filter expression.
   */
  findWhere(filter: Filter<T>): T | undefined {
    const { sql, params } = buildWhereClause(filter);
    return this.db
      .prepare(`SELECT * FROM "${this.table}" WHERE ${sql} LIMIT 1`)
      .get(...params) as T | undefined;
  }

  /**
   * Returns the count of rows matching `filter` using `COUNT(*)`.
   *
   * @param filter - A structured filter expression.
   */
  countWhere(filter: Filter<T>): number {
    const { sql, params } = buildWhereClause(filter);
    const row = this.db
      .prepare(`SELECT COUNT(*) AS n FROM "${this.table}" WHERE ${sql}`)
      .get(...params) as { n: number };
    return row.n;
  }

  /**
   * Closes the underlying `better-sqlite3` database connection.
   * The driver must not be used after calling this.
   */
  close(): void {
    this.db.close();
  }
}
