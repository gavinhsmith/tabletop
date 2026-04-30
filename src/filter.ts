import type { Row } from './driver.js';

/**
 * Operators available when filtering a single column value.
 * Using a scalar value directly is shorthand for `{ eq: value }`.
 *
 * @typeParam V - The column's value type.
 */
export type FieldFilter<V> =
  | V
  | { eq: V }
  | { ne: V }
  | { lt: V }
  | { lte: V }
  | { gt: V }
  | { gte: V }
  | { in: V[] }
  | { notIn: V[] }
  | { like: string }
  | { isNull: true }
  | { isNotNull: true };

/**
 * Per-column filter conditions derived from the row type.
 * `AND`, `OR`, and `NOT` are excluded from column keys since they are
 * reserved for the logical combinators on {@link Filter}.
 *
 * @typeParam T - The row shape.
 */
export type FieldFilters<T extends Row> = {
  [K in keyof Omit<T, 'AND' | 'OR' | 'NOT'>]?: FieldFilter<T[K]>;
};

/**
 * A structured filter expression that can be evaluated in JavaScript
 * via {@link matchesFilter} or translated to SQL by a driver that
 * implements `fetchWhere`.
 *
 * All conditions at the top level are combined with `AND`.
 *
 * @typeParam T - The row shape.
 *
 * @example
 * ```ts
 * // Simple equality (scalar shorthand)
 * const f1: Filter<User> = { name: 'Alice' };
 *
 * // Comparison operator
 * const f2: Filter<User> = { age: { gte: 18 } };
 *
 * // Logical combinator
 * const f3: Filter<User> = {
 *   OR: [{ age: { lt: 18 } }, { name: 'Carol' }],
 * };
 * ```
 */
export type Filter<T extends Row> = FieldFilters<T> & {
  /** All sub-filters must match. */
  AND?: Filter<T>[];
  /** At least one sub-filter must match. */
  OR?: Filter<T>[];
  /** The sub-filter must NOT match. */
  NOT?: Filter<T>;
};

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

const OPERATOR_KEYS = new Set([
  'eq', 'ne', 'lt', 'lte', 'gt', 'gte',
  'in', 'notIn', 'like', 'isNull', 'isNotNull',
]);

/** Returns true if `value` looks like an operator object (not a scalar). */
function isOperatorObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value as object).some((k) => OPERATOR_KEYS.has(k))
  );
}

/**
 * Converts a SQL LIKE pattern to a JavaScript RegExp.
 * `%` → `.*`, `_` → `.`. All other regex special chars are escaped.
 */
function likeToRegex(pattern: string): RegExp {
  const regexStr = pattern
    .split('')
    .map((char) => {
      if (char === '%') return '.*';
      if (char === '_') return '.';
      return char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${regexStr}$`, 'i');
}

/** Evaluates a single {@link FieldFilter} against a column value. */
function evaluateFieldFilter(value: unknown, filter: FieldFilter<unknown>): boolean {
  if (!isOperatorObject(filter)) {
    return value === filter;
  }
  if ('eq' in filter)        return value === filter.eq;
  if ('ne' in filter)        return value !== filter.ne;
  if ('lt' in filter)        return (value as number) < (filter.lt as number);
  if ('lte' in filter)       return (value as number) <= (filter.lte as number);
  if ('gt' in filter)        return (value as number) > (filter.gt as number);
  if ('gte' in filter)       return (value as number) >= (filter.gte as number);
  if ('in' in filter)        return (filter.in as unknown[]).includes(value);
  if ('notIn' in filter)     return !(filter.notIn as unknown[]).includes(value);
  if ('like' in filter)      return likeToRegex(filter.like as string).test(value as string);
  if ('isNull' in filter)    return value == null;
  if ('isNotNull' in filter) return value != null;
  return true;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Evaluates a {@link Filter} against a single row in JavaScript.
 *
 * Used by {@link ArrayDB} as a fallback when the driver does not implement
 * `fetchWhere`, and by drivers that do not generate SQL.
 *
 * @param row    - The row to test.
 * @param filter - The filter expression to evaluate.
 * @returns `true` if the row satisfies all conditions in `filter`.
 */
export function matchesFilter<T extends Row>(row: T, filter: Filter<T>): boolean {
  for (const [key, value] of Object.entries(filter as Record<string, unknown>)) {
    if (key === 'AND') {
      if (!(value as Filter<T>[]).every((f) => matchesFilter(row, f))) return false;
    } else if (key === 'OR') {
      if (!(value as Filter<T>[]).some((f) => matchesFilter(row, f))) return false;
    } else if (key === 'NOT') {
      if (matchesFilter(row, value as Filter<T>)) return false;
    } else {
      if (!evaluateFieldFilter(row[key], value as FieldFilter<unknown>)) return false;
    }
  }
  return true;
}
