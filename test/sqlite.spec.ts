import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import BetterSqlite3 from 'better-sqlite3';
import { SQLiteDriver } from '../src/sqlite/index.js';
import { ArrayDB } from '../src/index.js';

type User = { id: number; name: string; age: number };

describe('SQLiteDriver + ArrayDB', () => {
  let rawDb: BetterSqlite3.Database;
  let driver: SQLiteDriver<User>;
  let db: ArrayDB<User>;

  before(() => {
    rawDb = new BetterSqlite3(':memory:');
    rawDb.exec(`
      CREATE TABLE users (
        id   INTEGER PRIMARY KEY,
        name TEXT    NOT NULL,
        age  INTEGER NOT NULL
      )
    `);
    rawDb.exec(`INSERT INTO users VALUES (1, 'Alice', 30), (2, 'Bob', 17), (3, 'Carol', 25)`);
    driver = new SQLiteDriver<User>(rawDb, 'users');
    db = new ArrayDB(driver);
  });

  after(() => {
    if (rawDb.open) rawDb.close();
  });

  it('fetchAll returns all rows', () => {
    assert.equal(driver.fetchAll().length, 3);
  });

  it('filter returns adults only', () => {
    const adults = db.filter((u) => u.age >= 18);
    assert.equal(adults.length, 2);
    assert.ok(adults.every((u) => u.age >= 18));
  });

  it('find returns a row by name', () => {
    assert.deepEqual(
      db.find((u) => u.name === 'Alice'),
      { id: 1, name: 'Alice', age: 30 }
    );
  });

  it('find returns undefined for a missing name', () => {
    assert.equal(
      db.find((u) => u.name === 'Zara'),
      undefined
    );
  });

  it('map extracts a single column', () => {
    assert.deepEqual(
      db.map((u) => u.name),
      ['Alice', 'Bob', 'Carol']
    );
  });

  it('count returns 3', () => {
    assert.equal(db.count(), 3);
  });

  it('some detects a minor', () => {
    assert.equal(
      db.some((u) => u.age < 18),
      true
    );
  });

  it('every returns false when not all are adults', () => {
    assert.equal(
      db.every((u) => u.age >= 18),
      false
    );
  });

  it('insert adds a new row', () => {
    driver.insert({ id: 4, name: 'Dave', age: 22 });
    assert.equal(db.count(), 4);
    assert.ok(db.find((u) => u.name === 'Dave'));
  });

  it('delete removes matching rows and returns the count', () => {
    const removed = driver.delete((u) => u.name === 'Dave');
    assert.equal(removed, 1);
    assert.equal(db.count(), 3);
    assert.equal(
      db.find((u) => u.name === 'Dave'),
      undefined
    );
  });

  it('update modifies matching rows and returns the count', () => {
    const updated = driver.update((u) => u.name === 'Bob', { age: 18 });
    assert.equal(updated, 1);
    assert.equal(db.find((u) => u.name === 'Bob')?.age, 18);
  });

  it('close closes the underlying database', () => {
    driver.close();
    assert.equal(rawDb.open, false);
  });
});

describe('SQLiteDriver – Filter expression pushdown', () => {
  let rawDb: BetterSqlite3.Database;
  let driver: SQLiteDriver<User>;
  let db: ArrayDB<User>;

  before(() => {
    rawDb = new BetterSqlite3(':memory:');
    rawDb.exec(`
      CREATE TABLE users (
        id   INTEGER PRIMARY KEY,
        name TEXT    NOT NULL,
        age  INTEGER NOT NULL
      )
    `);
    rawDb.exec(`INSERT INTO users VALUES (1, 'Alice', 30), (2, 'Bob', 17), (3, 'Carol', 25)`);
    driver = new SQLiteDriver<User>(rawDb, 'users');
    db = new ArrayDB(driver);
  });

  after(() => {
    if (rawDb.open) rawDb.close();
  });

  it('filter({ age: { gte: 18 } }) returns adults', () => {
    const result = db.filter({ age: { gte: 18 } });
    assert.equal(result.length, 2);
    assert.ok(result.every((u) => u.age >= 18));
  });

  it('filter({ name: { like: "B%" } }) returns Bob', () => {
    const result = db.filter({ name: { like: 'B%' } });
    assert.equal(result.length, 1);
    assert.equal(result[0].name, 'Bob');
  });

  it('filter with AND returns single match', () => {
    const result = db.filter({ AND: [{ age: { gte: 18 } }, { name: { like: 'A%' } }] });
    assert.equal(result.length, 1);
    assert.equal(result[0].name, 'Alice');
  });

  it('filter with OR returns two matches', () => {
    const result = db.filter({ OR: [{ age: { lt: 18 } }, { name: 'Carol' }] });
    assert.equal(result.length, 2);
    const names = result.map((u) => u.name).sort();
    assert.deepEqual(names, ['Bob', 'Carol']);
  });

  it('find({ name: "Alice" }) returns Alice', () => {
    const result = db.find({ name: 'Alice' });
    assert.deepEqual(result, { id: 1, name: 'Alice', age: 30 });
  });

  it('find({ name: "Zara" }) returns undefined', () => {
    assert.equal(db.find({ name: 'Zara' }), undefined);
  });

  it('count() returns 3', () => {
    assert.equal(db.count(), 3);
  });

  it('count({ age: { gte: 18 } }) returns 2', () => {
    assert.equal(db.count({ age: { gte: 18 } }), 2);
  });
});
