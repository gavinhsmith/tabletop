import type { Filter } from './filter.js';

/**
 * The base constraint for all row types. Every row must be a plain object
 * with string keys so that drivers can inspect and transform columns uniformly.
 */
export type Row = Record<string, unknown>;

/**
 * The contract every database driver must satisfy.
 *
 * Only {@link Driver.fetchAll} and {@link Driver.close} are required.
 * Write methods (`insert`, `delete`, `update`) and pushdown methods
 * (`fetchWhere`, `findWhere`, `countWhere`) are optional — a read-only or
 * non-SQL driver can omit them without violating the interface.
 *
 * When pushdown methods are absent, {@link ArrayDB} falls back to
 * `fetchAll()` combined with the JavaScript evaluator `matchesFilter`.
 *
 * @typeParam T - The row shape for the target table.
 */
export interface Driver<T extends Row> {
  /**
   * Returns every row in the target table as a plain JavaScript object.
   * This is the primitive all {@link ArrayDB} read methods fall back to.
   */
  fetchAll(): T[];

  /**
   * Returns all rows matching `filter`, pushed down to the data layer.
   * When absent, {@link ArrayDB} falls back to `fetchAll()` + `matchesFilter`.
   *
   * @param filter - A structured filter expression.
   */
  fetchWhere?(filter: Filter<T>): T[];

  /**
   * Returns the first row matching `filter`, pushed down to the data layer.
   * Drivers should issue a `LIMIT 1` (or equivalent) for efficiency.
   * When absent, {@link ArrayDB} falls back to `fetchWhere(filter)[0]` or
   * `fetchAll()` + `matchesFilter`.
   *
   * @param filter - A structured filter expression.
   */
  findWhere?(filter: Filter<T>): T | undefined;

  /**
   * Returns the count of rows matching `filter`, pushed down to the data layer.
   * Drivers should issue a `COUNT(*)` query for efficiency.
   * When absent, {@link ArrayDB} falls back to `fetchWhere` or `fetchAll`.
   *
   * @param filter - A structured filter expression.
   */
  countWhere?(filter: Filter<T>): number;

  /**
   * Inserts a single row into the target table.
   *
   * @param row - The row to insert. All columns must be present.
   */
  insert?(row: T): void;

  /**
   * Deletes all rows that satisfy `predicate`.
   *
   * @param predicate - Receives each row; return `true` to delete it.
   * @returns The number of rows deleted.
   */
  delete?(predicate: (row: T) => boolean): number;

  /**
   * Applies `patch` to every row that satisfies `predicate`.
   *
   * @param predicate - Receives each row; return `true` to update it.
   * @param patch - Partial set of columns to overwrite.
   * @returns The number of rows updated.
   */
  update?(predicate: (row: T) => boolean, patch: Partial<T>): number;

  /**
   * Releases any resources held by the driver (connections, file handles, etc.).
   * The driver must not be used after this is called.
   */
  close(): void;
}
