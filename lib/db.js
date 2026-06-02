// lib/db.js — sql.js wrapper, persisted to disk
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

let db = null;
let dbPath = null;
let saveTimer = null;

async function init(dbFilePath) {
  dbPath = dbFilePath;
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const SQL = await initSqlJs();

  if (fs.existsSync(dbPath)) {
    const buf = fs.readFileSync(dbPath);
    db = new SQL.Database(buf);
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS wallets (
      address TEXT PRIMARY KEY,
      username TEXT,
      pnl REAL,
      vol REAL,
      rank INTEGER,
      win_rate REAL DEFAULT 0,
      closed_trades INTEGER DEFAULT 0,
      category TEXT DEFAULT '',
      last_seen_ts INTEGER DEFAULT 0,
      added_at INTEGER,
      active INTEGER DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS signals (
      id TEXT PRIMARY KEY,
      wallet TEXT,
      username TEXT,
      condition_id TEXT,
      asset TEXT,
      title TEXT,
      outcome TEXT,
      side TEXT,
      price REAL,
      size REAL,
      usdc_size REAL,
      event_slug TEXT,
      tx_hash TEXT,
      ts INTEGER,
      consensus_count INTEGER DEFAULT 1,
      notified INTEGER DEFAULT 0,
      created_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_signals_ts ON signals(ts DESC);
    CREATE INDEX IF NOT EXISTS idx_signals_cond ON signals(condition_id, outcome, ts);
    CREATE TABLE IF NOT EXISTS config (
      k TEXT PRIMARY KEY,
      v TEXT
    );
  `);
  persist();
}

function persist() {
  if (!db) return;
  const data = db.export();
  fs.writeFileSync(dbPath, Buffer.from(data));
}

// Debounced save: persist at most once per 2s to avoid I/O thrash
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persist();
  }, 2000);
}

function run(sql, params = []) {
  db.run(sql, params);
  save();
}

function all(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function get(sql, params = []) {
  const rows = all(sql, params);
  return rows[0] || null;
}

module.exports = { init, run, all, get, persist };
