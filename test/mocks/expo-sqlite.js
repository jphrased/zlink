/**
 * expo-sqlite on Node's built-in SQLite (node:sqlite). Same SQL engine family, real files on disk,
 * so migrations, VACUUM INTO and the backup file swap run for real.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');

const defaultDatabaseDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'zlink-db-'));
const norm = (args) => (args.length === 1 && Array.isArray(args[0]) ? args[0] : args).map((x) => (x === undefined ? null : typeof x === 'boolean' ? (x ? 1 : 0) : x));
const plain = (row) => (row ? { ...row } : null);

class Db {
  constructor(file) { this.file = file; this.d = new DatabaseSync(file); this.closed = false; }
  async execAsync(sql) { this.d.exec(sql); }
  async runAsync(sql, ...args) { const r = this.d.prepare(sql).run(...norm(args)); return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) }; }
  async getFirstAsync(sql, ...args) { return plain(this.d.prepare(sql).get(...norm(args))); }
  async getAllAsync(sql, ...args) { return this.d.prepare(sql).all(...norm(args)).map(plain); }
  async prepareAsync(sql) {
    const st = this.d.prepare(sql);
    return { executeAsync: async (...args) => { const r = st.run(...norm(args)); return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) }; }, finalizeAsync: async () => {} };
  }
  async withTransactionAsync(fn) {
    this.d.exec('BEGIN');
    try { await fn(); this.d.exec('COMMIT'); } catch (e) { this.d.exec('ROLLBACK'); throw e; }
  }
  async closeAsync() { if (!this.closed) { this.d.close(); this.closed = true; } }
}

async function openDatabaseAsync(name, _opts, dir) {
  const base = dir || defaultDatabaseDirectory;
  fs.mkdirSync(base, { recursive: true });
  return new Db(path.join(base, name));
}
module.exports = { openDatabaseAsync, defaultDatabaseDirectory, __Db: Db };
