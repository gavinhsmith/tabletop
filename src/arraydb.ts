import { matchesFilter, type Filter } from './filter.js';
import type { Driver, Row } from './driver.js';
import { createRequire } from 'node:module';

// Sentinel used to store `undefined` results in the cache (LRUCache drops
// actual `undefined` values and treats them as a missing entry).
const UNDEFINED_SENTINEL = Symbol('tabletop.undefined');

// Duck-type for the LRUCache instance — avoids a hard runtime dependency on
// lru-cache's own types while still giving us type safety inside this file.
interface Cache {
  has(key: string): boolean;
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  clear(): void;
}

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
 * **TTL caching** can be enabled via the `cache` constructor option. When
 * enabled, results from driver read calls are memoized for the configured
 * TTL. Use {@link enableCache}, {@link disableCache}, and {@link clearCache}
 * for runtime control. Requires `lru-cache` to be installed as a peer
 * dependency (`yarn add lru-cache`).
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
 * const db = new ArrayDB(
 *   new SQLiteDriver<User>(new Database('app.db'), 'users'),
 *   { cache: { ttl: 30_000 } },
 * );
 *
 * // JS predicate (always works)
 * const adults = db.filter(u => u.age >= 18);
 *
 * // Filter expression (SQL pushdown when supported)
 * const adults2 = db.filter({ age: { gte: 18 } });
 * ```
 */
export class ArrayDB<T extends Row> {
  private _cache: Cache | undefined;
  private _cacheEnabled = false;

  /**
   * @param driver - The driver that provides access to the underlying table.
   * @param options - Optional configuration. Pass `{ cache: { ttl } }` to
   *   enable TTL caching (requires `lru-cache` to be installed).
   */
  constructor(private readonly driver: Driver<T>, options?: ArrayDBOptions) {
    if (options?.cache) {
      let LRUCacheClass: new (opts: {
        ttl: number;
        max: number;
        allowStale: boolean;
        ttlAutopurge: boolean;
        perf?: { now(): number };
      }) => Cache;
      try {
        const _require = createRequire(import.meta.url);
        ({ LRUCache: LRUCacheClass } = _require('lru-cache') as {
          LRUCache: typeof LRUCacheClass;
        });
      } catch {
        throw new Error(
          'tabletop: cache options require "lru-cache" to be installed. Run: yarn add lru-cache',
        );
      }
      this._cache = new LRUCacheClass({
        ttl: options.cache.ttl,
        max: options.cache.max ?? 500,
        allowStale: false,
        ttlAutopurge: false,
        // Use Date.now so tests can mock it to simulate TTL expiry.
        perf: { now: () => Date.now() },
      });
      this._cacheEnabled = true;
    }
  }

  private _cachedCall<V>(key: string, fn: () => V): V {
    if (!this._cache || !this._cacheEnabled) return fn();
    if (this._cache.has(key)) {
      const cached = this._cache.get(key);
      return (cached === UNDEFINED_SENTINEL ? undefined : cached) as V;
    }
    const result = fn();
    // LRUCache silently drops `undefined` values; use a sentinel instead.
    this._cache.set(key, result === undefined ? UNDEFINED_SENTINEL : (result as unknown));
    return result;
  }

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
      return this._cachedCall('fetchAll', () => this.driver.fetchAll()).filter(arg);
    }
    if (this.driver.fetchWhere) {
      return this._cachedCall(
        'fetchWhere:' + JSON.stringify(arg),
        () => this.driver.fetchWhere!(arg),
      );
    }
    return this._cachedCall('fetchAll', () => this.driver.fetchAll()).filter((row) =>
      matchesFilter(row, arg),
    );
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
      return this._cachedCall('fetchAll', () => this.driver.fetchAll()).find(arg);
    }
    if (this.driver.findWhere) {
      return this._cachedCall(
        'findWhere:' + JSON.stringify(arg),
        () => this.driver.findWhere!(arg),
      );
    }
    if (this.driver.fetchWhere) {
      return this._cachedCall(
        'fetchWhere:' + JSON.stringify(arg),
        () => this.driver.fetchWhere!(arg),
      )[0];
    }
    return this._cachedCall('fetchAll', () => this.driver.fetchAll()).find((row) =>
      matchesFilter(row, arg),
    );
  }

  /**
   * Returns the zero-based index of the first row for which `predicate`
   * returns `true`, or `-1` if no row matches.
   *
   * @param predicate - Called with each row and its zero-based index.
   */
  findIndex(predicate: (row: T, index: number) => boolean): number {
    return this._cachedCall('fetchAll', () => this.driver.fetchAll()).findIndex(predicate);
  }

  /**
   * Returns a new array formed by applying `mapper` to every row.
   *
   * @param mapper - Transforms a row into the desired output value.
   * @typeParam U - The type produced by `mapper`.
   */
  map<U>(mapper: (row: T, index: number) => U): U[] {
    return this._cachedCall('fetchAll', () => this.driver.fetchAll()).map(mapper);
  }

  /**
   * Calls `callback` once for each row in fetch order.
   *
   * @param callback - Receives each row and its zero-based index.
   */
  forEach(callback: (row: T, index: number) => void): void {
    this._cachedCall('fetchAll', () => this.driver.fetchAll()).forEach(callback);
  }

  /**
   * Returns `true` if at least one row satisfies `predicate`, `false` otherwise.
   *
   * @param predicate - Called with each row and its zero-based index.
   */
  some(predicate: (row: T, index: number) => boolean): boolean {
    return this._cachedCall('fetchAll', () => this.driver.fetchAll()).some(predicate);
  }

  /**
   * Returns `true` if every row satisfies `predicate`, `false` otherwise.
   * Returns `true` for an empty table (vacuous truth).
   *
   * @param predicate - Called with each row and its zero-based index.
   */
  every(predicate: (row: T, index: number) => boolean): boolean {
    return this._cachedCall('fetchAll', () => this.driver.fetchAll()).every(predicate);
  }

  /**
   * Reduces all rows to a single value by repeatedly calling `reducer`.
   *
   * @param reducer - Combines the running accumulator with each row.
   * @param initial - The initial value of the accumulator.
   * @typeParam U - The type of the accumulated result.
   */
  reduce<U>(reducer: (accumulator: U, row: T, index: number) => U, initial: U): U {
    return this._cachedCall('fetchAll', () => this.driver.fetchAll()).reduce(reducer, initial);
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
      return this._cachedCall('fetchAll', () => this.driver.fetchAll()).length;
    }
    if (this.driver.countWhere) {
      return this._cachedCall(
        'countWhere:' + JSON.stringify(filter),
        () => this.driver.countWhere!(filter),
      );
    }
    if (this.driver.fetchWhere) {
      return this._cachedCall(
        'fetchWhere:' + JSON.stringify(filter),
        () => this.driver.fetchWhere!(filter),
      ).length;
    }
    return this._cachedCall('fetchAll', () => this.driver.fetchAll()).filter((row) =>
      matchesFilter(row, filter),
    ).length;
  }

  /**
   * Resumes caching. No-op if caching is already enabled or was never
   * configured (no `cache` option in the constructor).
   */
  enableCache(): void {
    this._cacheEnabled = true;
  }

  /**
   * Pauses caching and clears all current cache entries. Subsequent driver
   * calls go straight through until {@link enableCache} is called.
   */
  disableCache(): void {
    this._cacheEnabled = false;
    this._cache?.clear();
  }

  /**
   * Flushes all cache entries without changing the enabled/disabled state.
   * The next driver call will be a cache miss and will repopulate the cache.
   */
  clearCache(): void {
    this._cache?.clear();
  }

  /**
   * Releases the underlying driver's resources.
   * The instance must not be used after calling this.
   */
  close(): void {
    this._cache?.clear();
    this.driver.close();
  }
}
