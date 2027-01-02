/**
 * expo-sqlite on Node's built-in SQLite (node:sqlite). Same SQL engine family, real files on disk,
 * so migrations, VACUUM INTO and the backup file swap run for real.
 *
 * Fault injection (persistence-boundary tests): `__faults.add({ match, when, times, hold, error })`
 *  - match: RegExp tested against the SQL of a statement
 *  - when: 'before' (default) throws instead of running it; 'afterCommit' lets the surrounding transaction
 *    COMMIT and then rejects (an ambiguous result: the data is on disk but the caller sees an error)
 *  - hold: a Promise the statement waits for before running (writes that complete late / out of order)
 *  - times: how many matches it fires for (default 1, Infinity = until removed)
 * `__faults.clear()` removes them all. Production code sees the same rejected promises as on a device.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');

const defaultDatabaseDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'zlink-db-'));
const norm = (args) => (args.length === 1 && Array.isArray(args[0]) ? args[0] : args).map((x) => (x === undefined ? null : typeof x === 'boolean' ? (x ? 1 : 0) : x));
const plain = (row) => (row ? { ...row } : null);

const faultList = [];
const __faults = {
  add(f) { const x = { when: 'before', times: 1, fired: 0, ...f }; faultList.push(x); return x; },
  clear() { faultList.length = 0; },
  list: faultList,
};
async function gate(sql, inTx) {
  for (const f of [...faultList]) {
    if (f.fired >= f.times || !f.match.test(sql)) continue;
    if (f.hold) { f.fired++; await f.hold; continue; }
    if (f.when === 'before') { f.fired++; throw new Error(f.error || `SQLITE_IOERR: injected failure on ${sql.trim().slice(0, 40)}`); }
    if (f.when === 'afterCommit' && inTx) inTx.push(f);
  }
}

class Db {
  constructor(file) { this.file = file; this.d = new DatabaseSync(file); this.closed = false; this.tx = null; }
  async execAsync(sql) { await gate(sql, this.tx); this.d.exec(sql); }
  async runAsync(sql, ...args) { await gate(sql, this.tx); const r = this.d.prepare(sql).run(...norm(args)); return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) }; }
  async getFirstAsync(sql, ...args) { return plain(this.d.prepare(sql).get(...norm(args))); }
  async getAllAsync(sql, ...args) { return this.d.prepare(sql).all(...norm(args)).map(plain); }
  async prepareAsync(sql) {
    const st = this.d.prepare(sql);
    return { executeAsync: async (...args) => { await gate(sql, this.tx); const r = st.run(...norm(args)); return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) }; }, finalizeAsync: async () => {} };
  }
  async withTransactionAsync(fn) {
    this.d.exec('BEGIN');
    const pending = [];
    this.tx = pending;
    try { await fn(); } catch (e) { this.tx = null; this.d.exec('ROLLBACK'); throw e; }
    this.tx = null;
    this.d.exec('COMMIT');
    const late = pending.find((f) => f.fired < f.times);
    if (late) { late.fired++; throw new Error(late.error || 'SQLITE_BUSY: injected failure after commit'); }
  }
  /** On its own connection, as in expo-sqlite: a write elsewhere meanwhile really is "database is locked". */
  async withExclusiveTransactionAsync(fn) { const t = new Db(this.file); try { return await t.withTransactionAsync(() => fn(t)); } finally { await t.closeAsync(); } }
  async closeAsync() { if (!this.closed) { this.d.close(); this.closed = true; } }
}

async function openDatabaseAsync(name, _opts, dir) {
  const base = dir || defaultDatabaseDirectory;
  fs.mkdirSync(base, { recursive: true });
  return new Db(path.join(base, name));
}
module.exports = { openDatabaseAsync, defaultDatabaseDirectory, __Db: Db, __faults };
