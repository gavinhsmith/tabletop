import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { matchesFilter } from '../src/filter.js';
import { buildWhereClause } from '../src/sqlite/where.js';
import type { Filter } from '../src/filter.js';

type User = { id: number; name: string; age: number; score: number | null };

const alice: User = { id: 1, name: 'Alice', age: 30, score: 95 };
const bob: User = { id: 2, name: 'Bob', age: 17, score: null };
const carol: User = { id: 3, name: 'Carol', age: 25, score: 80 };

describe('matchesFilter', () => {
  it('empty filter matches any row', () => {
    assert.equal(matchesFilter(alice, {}), true);
  });

  it('scalar equality shorthand', () => {
    assert.equal(matchesFilter(alice, { name: 'Alice' }), true);
    assert.equal(matchesFilter(alice, { name: 'Bob' }), false);
  });

  it('eq operator', () => {
    assert.equal(matchesFilter(alice, { age: { eq: 30 } }), true);
    assert.equal(matchesFilter(alice, { age: { eq: 31 } }), false);
  });

  it('ne operator', () => {
    assert.equal(matchesFilter(alice, { age: { ne: 31 } }), true);
    assert.equal(matchesFilter(alice, { age: { ne: 30 } }), false);
  });

  it('lt operator', () => {
    assert.equal(matchesFilter(bob, { age: { lt: 18 } }), true);
    assert.equal(matchesFilter(alice, { age: { lt: 18 } }), false);
  });

  it('lte operator', () => {
    assert.equal(matchesFilter(bob, { age: { lte: 17 } }), true);
    assert.equal(matchesFilter(alice, { age: { lte: 17 } }), false);
  });

  it('gt operator', () => {
    assert.equal(matchesFilter(alice, { age: { gt: 18 } }), true);
    assert.equal(matchesFilter(bob, { age: { gt: 18 } }), false);
  });

  it('gte operator', () => {
    assert.equal(matchesFilter(alice, { age: { gte: 18 } }), true);
    assert.equal(matchesFilter(bob, { age: { gte: 18 } }), false);
  });

  it('in operator', () => {
    assert.equal(matchesFilter(alice, { age: { in: [30, 25] } }), true);
    assert.equal(matchesFilter(bob, { age: { in: [30, 25] } }), false);
  });

  it('in with empty array matches nothing', () => {
    assert.equal(matchesFilter(alice, { age: { in: [] } }), false);
  });

  it('notIn operator', () => {
    assert.equal(matchesFilter(bob, { age: { notIn: [30, 25] } }), true);
    assert.equal(matchesFilter(alice, { age: { notIn: [30, 25] } }), false);
  });

  it('notIn with empty array matches everything', () => {
    assert.equal(matchesFilter(alice, { age: { notIn: [] } }), true);
  });

  it('like operator — prefix wildcard', () => {
    assert.equal(matchesFilter(alice, { name: { like: 'Al%' } }), true);
    assert.equal(matchesFilter(bob, { name: { like: 'Al%' } }), false);
  });

  it('like operator — single-char wildcard', () => {
    assert.equal(matchesFilter(bob, { name: { like: 'B_b' } }), true);
    assert.equal(matchesFilter(alice, { name: { like: 'B_b' } }), false);
  });

  it('isNull operator', () => {
    assert.equal(matchesFilter(bob, { score: { isNull: true } }), true);
    assert.equal(matchesFilter(alice, { score: { isNull: true } }), false);
  });

  it('isNotNull operator', () => {
    assert.equal(matchesFilter(alice, { score: { isNotNull: true } }), true);
    assert.equal(matchesFilter(bob, { score: { isNotNull: true } }), false);
  });

  it('AND combinator — all sub-filters must match', () => {
    const f: Filter<User> = { AND: [{ age: { gte: 18 } }, { name: { like: 'A%' } }] };
    assert.equal(matchesFilter(alice, f), true);
    assert.equal(matchesFilter(carol, f), false);
  });

  it('OR combinator — at least one sub-filter must match', () => {
    const f: Filter<User> = { OR: [{ age: { lt: 18 } }, { name: 'Carol' }] };
    assert.equal(matchesFilter(bob, f), true);
    assert.equal(matchesFilter(carol, f), true);
    assert.equal(matchesFilter(alice, f), false);
  });

  it('NOT combinator — sub-filter must not match', () => {
    const f: Filter<User> = { NOT: { age: { gte: 18 } } };
    assert.equal(matchesFilter(bob, f), true);
    assert.equal(matchesFilter(alice, f), false);
  });

  it('multiple top-level fields are ANDed', () => {
    assert.equal(matchesFilter(alice, { age: { gte: 18 }, name: 'Alice' }), true);
    assert.equal(matchesFilter(alice, { age: { gte: 18 }, name: 'Bob' }), false);
  });
});

describe('buildWhereClause', () => {
  it('empty filter produces 1=1', () => {
    const { sql, params } = buildWhereClause<User>({});
    assert.equal(sql, '1=1');
    assert.deepEqual(params, []);
  });

  it('scalar equality shorthand', () => {
    const { sql, params } = buildWhereClause<User>({ name: 'Alice' });
    assert.equal(sql, '"name" = ?');
    assert.deepEqual(params, ['Alice']);
  });

  it('eq operator', () => {
    const { sql, params } = buildWhereClause<User>({ age: { eq: 30 } });
    assert.equal(sql, '"age" = ?');
    assert.deepEqual(params, [30]);
  });

  it('ne operator', () => {
    const { sql, params } = buildWhereClause<User>({ age: { ne: 30 } });
    assert.equal(sql, '"age" != ?');
    assert.deepEqual(params, [30]);
  });

  it('lt / lte / gt / gte operators', () => {
    assert.equal(buildWhereClause<User>({ age: { lt: 18 } }).sql, '"age" < ?');
    assert.equal(buildWhereClause<User>({ age: { lte: 18 } }).sql, '"age" <= ?');
    assert.equal(buildWhereClause<User>({ age: { gt: 18 } }).sql, '"age" > ?');
    assert.equal(buildWhereClause<User>({ age: { gte: 18 } }).sql, '"age" >= ?');
  });

  it('in operator with values', () => {
    const { sql, params } = buildWhereClause<User>({ age: { in: [25, 30] } });
    assert.equal(sql, '"age" IN (?, ?)');
    assert.deepEqual(params, [25, 30]);
  });

  it('in with empty array produces 0=1', () => {
    const { sql, params } = buildWhereClause<User>({ age: { in: [] } });
    assert.equal(sql, '0=1');
    assert.deepEqual(params, []);
  });

  it('notIn with values', () => {
    const { sql, params } = buildWhereClause<User>({ age: { notIn: [25, 30] } });
    assert.equal(sql, '"age" NOT IN (?, ?)');
    assert.deepEqual(params, [25, 30]);
  });

  it('notIn with empty array produces 1=1', () => {
    const { sql, params } = buildWhereClause<User>({ age: { notIn: [] } });
    assert.equal(sql, '1=1');
    assert.deepEqual(params, []);
  });

  it('like operator', () => {
    const { sql, params } = buildWhereClause<User>({ name: { like: 'A%' } });
    assert.equal(sql, '"name" LIKE ?');
    assert.deepEqual(params, ['A%']);
  });

  it('isNull operator', () => {
    const { sql, params } = buildWhereClause<User>({ score: { isNull: true } });
    assert.equal(sql, '"score" IS NULL');
    assert.deepEqual(params, []);
  });

  it('isNotNull operator', () => {
    const { sql, params } = buildWhereClause<User>({ score: { isNotNull: true } });
    assert.equal(sql, '"score" IS NOT NULL');
    assert.deepEqual(params, []);
  });

  it('multiple fields are ANDed', () => {
    const { sql, params } = buildWhereClause<User>({ age: { gte: 18 }, name: { like: 'A%' } });
    assert.ok(sql.includes('"age" >= ?'));
    assert.ok(sql.includes('"name" LIKE ?'));
    assert.ok(sql.includes(' AND '));
    assert.deepEqual(params, [18, 'A%']);
  });

  it('AND combinator wraps sub-clauses in parens', () => {
    const { sql } = buildWhereClause<User>({
      AND: [{ age: { gte: 18 } }, { name: { like: 'A%' } }],
    });
    assert.ok(sql.startsWith('('));
    assert.ok(sql.includes(' AND '));
  });

  it('OR combinator wraps sub-clauses in parens', () => {
    const { sql } = buildWhereClause<User>({
      OR: [{ age: { lt: 18 } }, { name: 'Carol' }],
    });
    assert.ok(sql.startsWith('('));
    assert.ok(sql.includes(' OR '));
  });

  it('NOT combinator wraps sub-clause', () => {
    const { sql } = buildWhereClause<User>({ NOT: { age: { gte: 18 } } });
    assert.ok(sql.startsWith('NOT ('));
  });

  it('column names are double-quoted', () => {
    const { sql } = buildWhereClause<User>({ name: 'Alice' });
    assert.ok(sql.includes('"name"'));
  });
});
