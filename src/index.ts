/**
 * @module tabletop
 *
 * Core exports for `tabletop`: the {@link ArrayDB} wrapper class and the
 * {@link Driver} interface needed to implement custom database backends.
 *
 * @example
 * ```ts
 * import { ArrayDB } from 'tabletop';
 * import { SQLiteDriver } from 'tabletop/sqlite';
 * import Database from 'better-sqlite3';
 *
 * type Product = { id: number; name: string; price: number };
 *
 * const db = new ArrayDB(
 *   new SQLiteDriver<Product>(new Database('shop.db'), 'products')
 * );
 *
 * const cheap = db.filter(p => p.price < 10);
 * ```
 */

export { ArrayDB } from './arraydb.js';
export type { CacheOptions, ArrayDBOptions } from './arraydb.js';
export type { Driver, Row } from './driver.js';
export { matchesFilter } from './filter.js';
export type { Filter, FieldFilter, FieldFilters } from './filter.js';
