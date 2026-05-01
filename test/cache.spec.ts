import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ArrayDB } from '../src/index.js';
import type { Driver, Row, Filter } from '../src/index.js';

type User = { id: number; name: string };

const seed: User[] = [
  { id: 1, name: 'Alice' },
  { id: 2, name: 'Bob' },
];

// Driver that tracks how many times each method is called
class TrackingDriver<T extends Row> implements Driver<T> {
  fetchAllCount = 0;
  fetchWhereCount = 0;
  findWhereCount = 0;
  countWhereCount = 0;
  closeCalled = false;

  constructor(private readonly rows: T[]) {}

  fetchAll(): T[] {
    this.fetchAllCount++;
    return [...this.rows];
  }

  fetchWhere(_filter: Filter<T>): T[] {
    this.fetchWhereCount++;
    return [...this.rows];
  }

  findWhere(_filter: Filter<T>): T | undefined {
    this.findWhereCount++;
    return this.rows[0];
  }

  countWhere(_filter: Filter<T>): number {
    this.countWhereCount++;
    return this.rows.length;
  }

  close(): void {
    this.closeCalled = true;
  }
}

// Driver with no pushdown (only fetchAll + close)
class PlainDriver<T extends Row> implements Driver<T> {
  fetchAllCount = 0;

  constructor(private readonly rows: T[]) {}

  fetchAll(): T[] {
    this.fetchAllCount++;
    return [...this.rows];
  }

  close(): void {}
}

describe('ArrayDB – TTL caching', () => {
  describe('no cache option', () => {
    it('does not cache — driver is called on every access', () => {
      const driver = new PlainDriver(seed);
      const db = new ArrayDB(driver);
      db.map((u) => u.name);
      db.map((u) => u.name);
      assert.equal(driver.fetchAllCount, 2);
    });
  });

  describe('cache miss then hit', () => {
    it('calls driver once; second call returns cached result', () => {
      const driver = new PlainDriver(seed);
      const db = new ArrayDB(driver, { cache: { ttl: 60_000 } });
      const first = db.map((u) => u.name);
      const second = db.map((u) => u.name);
      assert.equal(driver.fetchAllCount, 1);
      assert.deepEqual(first, second);
    });
  });

  describe('fetchAll shared across methods', () => {
    it('map() and forEach() share one fetchAll cache entry', () => {
      const driver = new PlainDriver(seed);
      const db = new ArrayDB(driver, { cache: { ttl: 60_000 } });
      db.map((u) => u.id);
      const names: string[] = [];
      db.forEach((u) => names.push(u.name));
      assert.equal(driver.fetchAllCount, 1);
    });
  });

  describe('TTL expiry', () => {
    it('calls driver again after TTL expires', () => {
      const driver = new PlainDriver(seed);
      const db = new ArrayDB(driver, { cache: { ttl: 100 } });
      db.map((u) => u.name); // populates cache

      // Advance time past TTL
      const orig = Date.now;
      Date.now = () => orig() + 200;
      try {
        db.map((u) => u.name); // cache expired → hits driver again
        assert.equal(driver.fetchAllCount, 2);
      } finally {
        Date.now = orig;
      }
    });
  });

  describe('disableCache()', () => {
    it('bypasses cache — driver called on every access', () => {
      const driver = new PlainDriver(seed);
      const db = new ArrayDB(driver, { cache: { ttl: 60_000 } });
      db.map((u) => u.name); // warm cache
      db.disableCache();
      db.map((u) => u.name); // should hit driver
      db.map((u) => u.name); // should hit driver again
      assert.equal(driver.fetchAllCount, 3);
    });

    it('clears existing cache entries on disable', () => {
      const driver = new PlainDriver(seed);
      const db = new ArrayDB(driver, { cache: { ttl: 60_000 } });
      db.map((u) => u.name); // warm cache
      db.disableCache();
      db.enableCache();
      db.map((u) => u.name); // cache was cleared on disable → hits driver
      assert.equal(driver.fetchAllCount, 2);
    });
  });

  describe('enableCache()', () => {
    it('resumes caching after disable', () => {
      const driver = new PlainDriver(seed);
      const db = new ArrayDB(driver, { cache: { ttl: 60_000 } });
      db.disableCache();
      db.enableCache();
      db.map((u) => u.name);
      db.map((u) => u.name);
      assert.equal(driver.fetchAllCount, 1); // cached after first call
    });
  });

  describe('clearCache()', () => {
    it('flushes entries; next call hits driver', () => {
      const driver = new PlainDriver(seed);
      const db = new ArrayDB(driver, { cache: { ttl: 60_000 } });
      db.map((u) => u.name); // warm
      db.clearCache();
      db.map((u) => u.name); // miss
      assert.equal(driver.fetchAllCount, 2);
    });

    it('leaves cache enabled after clear', () => {
      const driver = new PlainDriver(seed);
      const db = new ArrayDB(driver, { cache: { ttl: 60_000 } });
      db.clearCache();
      db.map((u) => u.name);
      db.map((u) => u.name);
      assert.equal(driver.fetchAllCount, 1); // still caching after clear
    });
  });

  describe('close()', () => {
    it('clears cache and delegates to driver.close()', () => {
      const driver = new TrackingDriver(seed);
      const db = new ArrayDB(driver, { cache: { ttl: 60_000 } });
      db.map((u) => u.name); // warm cache
      db.close();
      assert.equal(driver.closeCalled, true);
      // After close, cache should be empty (re-enable to verify)
      db.enableCache();
      db.map((u) => u.name);
      assert.equal(driver.fetchAllCount, 2); // had to fetch again after close cleared cache
    });
  });

  describe('pushdown caching', () => {
    it('caches fetchWhere results keyed by filter', () => {
      const driver = new TrackingDriver(seed);
      const db = new ArrayDB(driver, { cache: { ttl: 60_000 } });
      db.filter({ name: 'Alice' });
      db.filter({ name: 'Alice' }); // same filter → cache hit
      db.filter({ name: 'Bob' });   // different filter → cache miss
      assert.equal(driver.fetchWhereCount, 2);
    });

    it('caches findWhere results — including undefined (no match)', () => {
      const driver = new TrackingDriver<User>([]);
      const db = new ArrayDB(driver, { cache: { ttl: 60_000 } });
      db.find({ name: 'Ghost' }); // driver returns undefined (rows is empty, findWhere returns rows[0] = undefined)
      db.find({ name: 'Ghost' }); // should be a cache hit, not another driver call
      assert.equal(driver.findWhereCount, 1);
    });

    it('caches countWhere results', () => {
      const driver = new TrackingDriver(seed);
      const db = new ArrayDB(driver, { cache: { ttl: 60_000 } });
      db.count({ name: 'Alice' });
      db.count({ name: 'Alice' }); // cache hit
      assert.equal(driver.countWhereCount, 1);
    });
  });
});
