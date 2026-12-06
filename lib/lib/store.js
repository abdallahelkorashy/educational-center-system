'use strict';
/*
 * Data access layer.
 *
 * The demo stores everything in one JSON document (data/db.json) so that it can
 * run on any laptop with Node installed and nothing else: no MySQL server, no
 * native modules to compile. The document is organised as tables with the same
 * shape the MySQL schema would have, and every write goes through this module,
 * so replacing this file with real SQL queries would not touch the API layer.
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

let db = null;

function init() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  let created = false;
  if (fs.existsSync(DB_FILE)) {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } else {
    db = require('./seed').build();
    created = true;
    persist();
  }
  const backup = backupIfNeeded();
  return { created, backup };
}

function persist() {
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE); // atomic replace: a crash never leaves half a file
}

// Business requirement: "backup data every day".
function backupIfNeeded() {
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const target = path.join(BACKUP_DIR, `db-${stamp}.json`);
  if (fs.existsSync(target)) return null;
  fs.copyFileSync(DB_FILE, target);
  return path.basename(target);
}

function table(name) {
  if (!db || !db[name]) throw new Error(`unknown table: ${name}`);
  return db[name];
}

function all(name) {
  return table(name);
}

function find(name, predicate) {
  return table(name).find(predicate) || null;
}

function where(name, predicate) {
  return table(name).filter(predicate);
}

function byId(name, id) {
  return find(name, (row) => row.id === id);
}

function nextId(name, prefix, width = 4) {
  const rows = table(name);
  let max = 0;
  for (const row of rows) {
    const match = String(row.id || '').match(/(\d+)$/);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${prefix}-${String(max + 1).padStart(width, '0')}`;
}

function insert(name, row) {
  table(name).push(row);
  persist();
  return row;
}

function update(name, id, patch) {
  const row = byId(name, id);
  if (!row) return null;
  Object.assign(row, patch);
  persist();
  return row;
}

function remove(name, id) {
  const rows = table(name);
  const index = rows.findIndex((row) => row.id === id);
  if (index === -1) return false;
  rows.splice(index, 1);
  persist();
  return true;
}

function save() {
  persist();
}

module.exports = { init, all, find, where, byId, nextId, insert, update, remove, save, backupIfNeeded, DB_FILE };
