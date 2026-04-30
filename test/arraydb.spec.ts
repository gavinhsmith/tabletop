import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { ArrayDB } from '../src/index.js';
import type { Driver, Row, Filter } from '../src/index.js';

class MockDriver<T extends Row> implements Driver<T> {
  private rows: T[];
  closed = false;

  constructor(rows: T[]) {
    this.rows = [...rows];
  }

  fetchAll(): T[] {
    return [...this.rows];
  }

  close(): void {
    this.closed = true;
  }
}

type User = { id: number; name: string; age: number };

const seed: User[] = [
  { id: 1, name: 'Alice', age: 30 },
  { id: 2, name: 'Bob', age: 17 },
  { id: 3, name: 'Carol', age: 25 },
];

describe('ArrayDB', () => {
  let db: ArrayDB<User>;
  let driver: MockDriver<User>;

  before(() => {
    driver = new MockDriver(seed);
    db = new ArrayDB(driver);
  });

  describe('filter', () => {
    it('returns matching rows', () => {
      assert.deepEqual(
        db.filter((u) => u.age >= 18),
        [seed[0], seed[2]]
      );
    });

    it('returns empty array when no rows match', () => {
      assert.deepEqual(
        db.filter((u) => u.age > 100),
        []
      );
    });
  });

  describe('find', () => {
    it('returns the first matching row', () => {
      assert.deepEqual(
        db.find((u) => u.name === 'Bob'),
        seed[1]
      );
    });

    it('returns undefined when no row matches', () => {
      assert.equal(
        db.find((u) => u.name === 'Zara'),
        undefined
      );
    });
  });

  describe('findIndex', () => {
    it('returns the index of the first matching row', () => {
      assert.equal(
        db.findIndex((u) => u.name === 'Carol'),
        2
      );
    });

    it('returns -1 when no row matches', () => {
      assert.equal(
        db.findIndex((u) => u.name === 'Zara'),
        -1
      );
    });
  });

  describe('map', () => {
    it('transforms all rows', () => {
      assert.deepEqual(
        db.map((u) => u.name),
        ['Alice', 'Bob', 'Carol']
      );
    });
  });

  describe('forEach', () => {
    it('iterates all rows', () => {
      const names: string[] = [];
      db.forEach((u) => names.push(u.name));
      assert.deepEqual(names, ['Alice', 'Bob', 'Carol']);
    });
  });

  describe('some', () => {
    it('returns true when at least one row matches', () => {
      assert.equal(
        db.some((u) => u.age < 18),
        true
      );
    });

    it('returns false when no row matches', () => {
      assert.equal(
        db.some((u) => u.age > 100),
        false
      );
    });
  });

  describe('every', () => {
    it('returns true when all rows match', () => {
      assert.equal(
        db.every((u) => u.age > 0),
        true
      );
    });

    it('returns false when any row does not match', () => {
      assert.equal(
        db.every((u) => u.age >= 18),
        false
      );
    });
  });

  describe('reduce', () => {
    it('accumulates a value across all rows', () => {
      assert.equal(
        db.reduce((sum, u) => sum + u.age, 0),
        72
      );
    });
  });

  describe('count', () => {
    it('returns the total number of rows', () => {
      assert.equal(db.count(), 3);
    });
  });

  describe('close', () => {
    it('delegates to the driver', () => {
      db.close();
      assert.equal(driver.closed, true);
    });
  });
});

// ---------------------------------------------------------------------------
// Filter expression dispatch (pushdown vs fallback)
// ---------------------------------------------------------------------------

class MockDriverWithPushdown<T extends Row> implements Driver<T> {
  fetchWhereCalled = 0;
  findWhereCalled = 0;
  countWhereCalled = 0;

  constructor(private readonly rows: T[]) {}

  fetchAll(): T[] {
    return [...this.rows];
  }

  fetchWhere(_filter: Filter<T>): T[] {
    this.fetchWhereCalled++;
    return [...this.rows];
  }

  findWhere(_filter: Filter<T>): T | undefined {
    this.findWhereCalled++;
    return this.rows[0];
  }

  countWhere(_filter: Filter<T>): number {
    this.countWhereCalled++;
    return this.rows.length;
  }

  close(): void {}
}

describe('ArrayDB – Filter expression dispatch', () => {
  const rows: User[] = [
    { id: 1, name: 'Alice', age: 30 },
    { id: 2, name: 'Bob', age: 17 },
  ];

  describe('filter(Filter<T>)', () => {
    it('calls driver.fetchWhere when available', () => {
      const pushdownDriver = new MockDriverWithPushdown<User>(rows);
      const pushdownDb = new ArrayDB(pushdownDriver);
      pushdownDb.filter({ age: { gte: 18 } });
      assert.equal(pushdownDriver.fetchWhereCalled, 1);
    });

    it('falls back to fetchAll + matchesFilter when no pushdown', () => {
      const plainDriver = new MockDriver<User>(rows);
      const plainDb = new ArrayDB(plainDriver);
      const result = plainDb.filter({ age: { gte: 18 } });
      assert.deepEqual(result, [rows[0]]);
    });
  });

  describe('find(Filter<T>)', () => {
    it('calls driver.findWhere when available', () => {
      const pushdownDriver = new MockDriverWithPushdown<User>(rows);
      const pushdownDb = new ArrayDB(pushdownDriver);
      pushdownDb.find({ name: 'Alice' });
      assert.equal(pushdownDriver.findWhereCalled, 1);
    });

    it('calls driver.fetchWhere[0] when findWhere absent', () => {
      const fetchWhereOnlyDriver: Driver<User> = {
        fetchAll: () => [...rows],
        fetchWhere: (_filter: Filter<User>) => rows.filter((r) => r.name === 'Alice'),
        close: () => {},
      };
      const fetchWhereDb = new ArrayDB(fetchWhereOnlyDriver);
      const result = fetchWhereDb.find({ name: 'Alice' });
      assert.deepEqual(result, rows[0]);
    });

    it('falls back to fetchAll + matchesFilter when no pushdown', () => {
      const plainDriver = new MockDriver<User>(rows);
      const plainDb = new ArrayDB(plainDriver);
      const result = plainDb.find({ name: 'Bob' });
      assert.deepEqual(result, rows[1]);
    });
  });

  describe('count(Filter<T>)', () => {
    it('calls driver.countWhere when available', () => {
      const pushdownDriver = new MockDriverWithPushdown<User>(rows);
      const pushdownDb = new ArrayDB(pushdownDriver);
      pushdownDb.count({ age: { gte: 18 } });
      assert.equal(pushdownDriver.countWhereCalled, 1);
    });

    it('uses fetchWhere.length when countWhere absent', () => {
      const fetchWhereOnlyDriver: Driver<User> = {
        fetchAll: () => [...rows],
        fetchWhere: (_filter: Filter<User>) => rows.filter((r) => r.age >= 18),
        close: () => {},
      };
      const fetchWhereDb = new ArrayDB(fetchWhereOnlyDriver);
      assert.equal(fetchWhereDb.count({ age: { gte: 18 } }), 1);
    });

    it('falls back to fetchAll + matchesFilter when no pushdown', () => {
      const plainDriver = new MockDriver<User>(rows);
      const plainDb = new ArrayDB(plainDriver);
      assert.equal(plainDb.count({ age: { gte: 18 } }), 1);
    });

    it('count() without filter still returns total rows', () => {
      const pushdownDriver = new MockDriverWithPushdown<User>(rows);
      const pushdownDb = new ArrayDB(pushdownDriver);
      assert.equal(pushdownDb.count(), 2);
      assert.equal(pushdownDriver.countWhereCalled, 0);
    });
  });
});
