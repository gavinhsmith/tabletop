import { matchesFilter, type Filter } from './filter.js';
import type { Driver, Row } from './driver.js';

/**
 * A database table wrapper that exposes the standard JavaScript `Array`
 * iteration API (`filter`, `map`, `find`, etc.) over any {@link Driver}.
 *
 * **`filter`, `find`, and `count`** accept either a JS predicate function
 * or a structured {@link Filter} expression. When a `Filter` is provided
 * and the driver implements the corresponding pushdown method (`fetchWhere`,
 * `findWhere`, `countWhere`), the condition is evaluated by the database
 * engine rather than in JavaScript. Drivers without pushdown support fall
 * back to `fetchAll()` + the JS evaluator `matchesFilter`.
 *
 * All other methods (`map`, `forEach`, `some`, `every`, `reduce`,
 * `findIndex`) always use `fetchAll()`.
 *
 * @typeParam T - The row shape of the underlying table.
 *
 * @example
 * ```ts
 * import Database from 'better-sqlite3';
 * import { ArrayDB } from 'tabletop';
 * import { SQLiteDriver } from 'tabletop/sqlite';
 *
 * type User = { id: number; name: string; age: number };
 *
 * const db = new ArrayDB(new SQLiteDriver<User>(new Database('app.db'), 'users'));
 *
 * // JS predicate (always works)
 * const adults = db.filter(u => u.age >= 18);
 *
 * // Filter expression (SQL pushdown when supported)
 * const adults2 = db.filter({ age: { gte: 18 } });
 * ```
 */
/** Options for enabling TTL caching in {@link ArrayDB}. Requires `lru-cache` to be installed. */
export interface CacheOptions {
  /** How long in milliseconds a cached result stays valid. */
  ttl: number;
  /** Maximum number of distinct cache entries. Defaults to 500. */
  max?: number;
}

/** Constructor options for {@link ArrayDB}. */
export interface ArrayDBOptions {
  /** When provided, results from driver read calls are cached with the given TTL. */
  cache?: CacheOptions;
}

export class ArrayDB<T extends Row> {
  /**
   * @param driver - The driver that provides access to the underlying table.
   * @param _options - Optional constructor options (e.g. TTL caching).
   */
  constructor(private readonly driver: Driver<T>, _options?: ArrayDBOptions) {}

  /**
   * Returns all rows for which `predicate` returns `true`.
   * Always uses `fetchAll()` — no SQL pushdown.
   *
   * @param predicate - Called with each row and its zero-based index.
   * @returns A new array containing only the matching rows.
   */
  filter(predicate: (row: T, index: number) => boolean): T[];
  /**
   * Returns all rows matching `filter`.
   * Uses `driver.fetchWhere` if available, otherwise falls back to
   * `fetchAll()` + {@link matchesFilter}.
   *
   * @param filter - A structured filter expression.
   * @returns A new array containing only the matching rows.
   */
  filter(filter: Filter<T>): T[];
  filter(arg: ((row: T, index: number) => boolean) | Filter<T>): T[] {
    if (typeof arg === 'function') {
      return this.driver.fetchAll().filter(arg);
    }
    if (this.driver.fetchWhere) {
      return this.driver.fetchWhere(arg);
    }
    return this.driver.fetchAll().filter((row) => matchesFilter(row, arg));
  }

  /**
   * Returns the first row for which `predicate` returns `true`,
   * or `undefined` if no row matches.
   * Always uses `fetchAll()` — no SQL pushdown.
   *
   * @param predicate - Called with each row and its zero-based index.
   */
  find(predicate: (row: T, index: number) => boolean): T | undefined;
  /**
   * Returns the first row matching `filter`, or `undefined` if none match.
   * Uses `driver.findWhere` (with `LIMIT 1`) if available, then
   * `driver.fetchWhere`, then `fetchAll()` + {@link matchesFilter}.
   *
   * @param filter - A structured filter expression.
   */
  find(filter: Filter<T>): T | undefined;
  find(arg: ((row: T, index: number) => boolean) | Filter<T>): T | undefined {
    if (typeof arg === 'function') {
      return this.driver.fetchAll().find(arg);
    }
    if (this.driver.findWhere) {
      return this.driver.findWhere(arg);
    }
    if (this.driver.fetchWhere) {
      return this.driver.fetchWhere(arg)[0];
    }
    return this.driver.fetchAll().find((row) => matchesFilter(row, arg));
  }

  /**
   * Returns the zero-based index of the first row for which `predicate`
   * returns `true`, or `-1` if no row matches.
   *
   * @param predicate - Called with each row and its zero-based index.
   */
  findIndex(predicate: (row: T, index: number) => boolean): number {
    return this.driver.fetchAll().findIndex(predicate);
  }

  /**
   * Returns a new array formed by applying `mapper` to every row.
   *
   * @param mapper - Transforms a row into the desired output value.
   * @typeParam U - The type produced by `mapper`.
   */
  map<U>(mapper: (row: T, index: number) => U): U[] {
    return this.driver.fetchAll().map(mapper);
  }

  /**
   * Calls `callback` once for each row in fetch order.
   *
   * @param callback - Receives each row and its zero-based index.
   */
  forEach(callback: (row: T, index: number) => void): void {
    this.driver.fetchAll().forEach(callback);
  }

  /**
   * Returns `true` if at least one row satisfies `predicate`, `false` otherwise.
   *
   * @param predicate - Called with each row and its zero-based index.
   */
  some(predicate: (row: T, index: number) => boolean): boolean {
    return this.driver.fetchAll().some(predicate);
  }

  /**
   * Returns `true` if every row satisfies `predicate`, `false` otherwise.
   * Returns `true` for an empty table (vacuous truth).
   *
   * @param predicate - Called with each row and its zero-based index.
   */
  every(predicate: (row: T, index: number) => boolean): boolean {
    return this.driver.fetchAll().every(predicate);
  }

  /**
   * Reduces all rows to a single value by repeatedly calling `reducer`.
   *
   * @param reducer - Combines the running accumulator with each row.
   * @param initial - The initial value of the accumulator.
   * @typeParam U - The type of the accumulated result.
   */
  reduce<U>(reducer: (accumulator: U, row: T, index: number) => U, initial: U): U {
    return this.driver.fetchAll().reduce(reducer, initial);
  }

  /**
   * Returns the total number of rows in the table.
   * Uses `fetchAll().length` — no SQL pushdown.
   */
  count(): number;
  /**
   * Returns the number of rows matching `filter`.
   * Uses `driver.countWhere` (`COUNT(*)`) if available, then
   * `driver.fetchWhere(...).length`, then `fetchAll()` + {@link matchesFilter}.
   *
   * @param filter - A structured filter expression.
   */
  count(filter: Filter<T>): number;
  count(filter?: Filter<T>): number {
    if (filter === undefined) {
      return this.driver.fetchAll().length;
    }
    if (this.driver.countWhere) {
      return this.driver.countWhere(filter);
    }
    if (this.driver.fetchWhere) {
      return this.driver.fetchWhere(filter).length;
    }
    return this.driver.fetchAll().filter((row) => matchesFilter(row, filter)).length;
  }

  /**
   * Releases the underlying driver's resources.
   * The instance must not be used after calling this.
   */
  close(): void {
    this.driver.close();
  }
}
