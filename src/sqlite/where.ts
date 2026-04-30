import type { Row } from '../driver.js';
import type { Filter, FieldFilter } from '../filter.js';

/** The result of {@link buildWhereClause}: a parameterized SQL fragment and its bound values. */
export type WhereClause = { sql: string; params: unknown[] };

/**
 * Translates a single {@link FieldFilter} for one column into a SQL fragment.
 *
 * @param col         - The double-quoted column expression, e.g. `"age"`.
 * @param fieldFilter - The filter value for that column.
 */
function buildFieldClause(col: string, fieldFilter: FieldFilter<unknown>): WhereClause {
  // Scalar shorthand: { age: 30 } means equality
  if (
    typeof fieldFilter !== 'object' ||
    fieldFilter === null ||
    Array.isArray(fieldFilter)
  ) {
    return { sql: `${col} = ?`, params: [fieldFilter] };
  }

  const op = fieldFilter as Record<string, unknown>;

  if ('eq' in op)  return { sql: `${col} = ?`,  params: [op.eq] };
  if ('ne' in op)  return { sql: `${col} != ?`, params: [op.ne] };
  if ('lt' in op)  return { sql: `${col} < ?`,  params: [op.lt] };
  if ('lte' in op) return { sql: `${col} <= ?`, params: [op.lte] };
  if ('gt' in op)  return { sql: `${col} > ?`,  params: [op.gt] };
  if ('gte' in op) return { sql: `${col} >= ?`, params: [op.gte] };

  if ('in' in op) {
    const values = op.in as unknown[];
    // Empty IN () is a SQL syntax error; substitute an always-false clause
    if (values.length === 0) return { sql: '0=1', params: [] };
    return { sql: `${col} IN (${values.map(() => '?').join(', ')})`, params: values };
  }

  if ('notIn' in op) {
    const values = op.notIn as unknown[];
    // Empty NOT IN () is vacuously true
    if (values.length === 0) return { sql: '1=1', params: [] };
    return { sql: `${col} NOT IN (${values.map(() => '?').join(', ')})`, params: values };
  }

  if ('like' in op)      return { sql: `${col} LIKE ?`,    params: [op.like] };
  if ('isNull' in op)    return { sql: `${col} IS NULL`,    params: [] };
  if ('isNotNull' in op) return { sql: `${col} IS NOT NULL`, params: [] };

  // Unknown operator key — no-op
  return { sql: '1=1', params: [] };
}

/**
 * Recursively translates a {@link Filter} into a parameterized SQL `WHERE`
 * clause fragment (without the `WHERE` keyword).
 *
 * Column names are always double-quoted to handle reserved words and
 * mixed-case identifiers safely.
 *
 * Returns `{ sql: '1=1', params: [] }` for an empty filter so callers can
 * unconditionally append `WHERE <sql>` without special-casing.
 *
 * @example
 * ```ts
 * const { sql, params } = buildWhereClause<User>({ age: { gte: 18 }, name: { like: 'A%' } });
 * // sql    → '"age" >= ? AND "name" LIKE ?'
 * // params → [18, 'A%']
 * ```
 */
export function buildWhereClause<T extends Row>(filter: Filter<T>): WhereClause {
  const clauses: string[] = [];
  const params: unknown[] = [];

  for (const [key, value] of Object.entries(filter as Record<string, unknown>)) {
    if (key === 'AND') {
      const subs = (value as Filter<T>[]).map(buildWhereClause);
      clauses.push(`(${subs.map((s) => s.sql).join(' AND ')})`);
      params.push(...subs.flatMap((s) => s.params));
    } else if (key === 'OR') {
      const subs = (value as Filter<T>[]).map(buildWhereClause);
      clauses.push(`(${subs.map((s) => s.sql).join(' OR ')})`);
      params.push(...subs.flatMap((s) => s.params));
    } else if (key === 'NOT') {
      const sub = buildWhereClause(value as Filter<T>);
      clauses.push(`NOT (${sub.sql})`);
      params.push(...sub.params);
    } else {
      const { sql, params: p } = buildFieldClause(`"${key}"`, value as FieldFilter<unknown>);
      clauses.push(sql);
      params.push(...p);
    }
  }

  if (clauses.length === 0) return { sql: '1=1', params: [] };
  return { sql: clauses.join(' AND '), params };
}
