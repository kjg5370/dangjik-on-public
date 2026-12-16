// SQLite(node:sqlite)를 Cloudflare D1과 같은 모양으로 감쌉니다.
//   functions/api/*.js가 쓰는 것만: db.prepare(sql).bind(...).first / .all / .run, db.batch([...])
//   D1도 SQLite라 migrations/*.sql을 그대로 씁니다. 실행한 파일은 _migrations 표에 적어 두고 다시 실행하지 않습니다.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// D1처럼: undefined는 넣을 수 없고(null로), true/false는 1/0
function val(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}
function plain(row) { return row ? Object.assign({}, row) : null; }

class Stmt {
  constructor(db, sql, args) { this.db = db; this.sql = sql; this.args = args || []; }
  bind(...args) { return new Stmt(this.db, this.sql, args.map(val)); }
  _s() { return this.db.prepare(this.sql); }
  async first(col) {
    const row = plain(this._s().get(...this.args));
    if (col === undefined) return row;
    return row ? (row[col] === undefined ? null : row[col]) : null;
  }
  async all() { return this._all(); }
  _all() { return { success: true, results: this._s().all(...this.args).map(plain), meta: {} }; }
  async run() { return this._run(); }
  _run() {
    const r = this._s().run(...this.args);
    return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  // batch 안에서: 읽는 문장은 결과를, 쓰는 문장은 바뀐 수를
  _exec() { return /^\s*(SELECT|WITH|PRAGMA)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql) ? this._all() : this._run(); }
}

class D1Like {
  constructor(db) { this.db = db; }
  prepare(sql) { return new Stmt(this.db, sql); }
  // D1 batch: 한 트랜잭션으로 차례로 실행, 하나라도 실패하면 모두 되돌림
  async batch(stmts) {
    this.db.exec('BEGIN');
    try {
      const out = stmts.map((s) => s._exec());
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async exec(sql) { this.db.exec(sql); return { count: 1 }; }
}

export function openDb(file, migDir) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT name FROM _migrations').all().map((r) => r.name));
  const files = fs.existsSync(migDir) ? fs.readdirSync(migDir).filter((f) => /^\d+.*\.sql$/.test(f)).sort() : [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(migDir, f), 'utf8');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO _migrations (name, at) VALUES (?, ?)').run(f, new Date().toISOString());
      db.exec('COMMIT');
      console.log('  · 표 만들기: ' + f);
    } catch (e) {
      db.exec('ROLLBACK');
      throw new Error('migrations/' + f + ' 실행 실패: ' + e.message);
    }
  }
  return new D1Like(db);
}
