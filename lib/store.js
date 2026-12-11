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
    if (migrate()) persist();
  } else {
    db = require('./seed').build();
    created = true;
    persist();
  }
  const backup = backupIfNeeded();
  return { created, backup };
}

// Shape changes made after a database already exists on someone's laptop: an
// old data/db.json keeps working instead of having to be deleted. Each step is
// safe to run twice, so the check is the shape of the document, not a version.
function migrate() {
  let changed = false;

  if (!Array.isArray(db.enrollments)) {
    // Before enrolments existed a student had one course, in students.courseId.
    db.enrollments = db.students.map((student, index) => ({
      id: `ENR-${String(index + 1).padStart(4, '0')}`,
      studentId: student.id,
      courseId: student.courseId,
      status: 'active',
      requestedAt: student.enrolledAt || new Date().toISOString(),
      activatedAt: student.enrolledAt || new Date().toISOString(),
      activatedBy: 'system',
    }));
    changed = true;
  }

  if (!Array.isArray(db.centerPayments)) {
    db.centerPayments = [];
    changed = true;
  }

  // The centre's own running costs: rent, electricity, water, maintenance,
  // salaries. Revenue alone never answered "what is the actual profit".
  if (!Array.isArray(db.expenses)) {
    db.expenses = [];
    changed = true;
  }

  // Every message that left the building: absence notices, monthly reports and
  // notes to a parent, with what was sent, to whom and when.
  if (!Array.isArray(db.notifications)) {
    db.notifications = [];
    changed = true;
  }

  // One row per signed-in session. The token carries the session's jti, so a
  // token whose row is gone or revoked stops working: that is what makes
  // "sign out" end the session on the server and not only in the browser.
  if (!Array.isArray(db.userSessions)) {
    db.userSessions = [];
    changed = true;
  }

  // Student codes are unique and never reused. A database written before that
  // was true may hold two students with the same code; the first holder keeps
  // it and the later ones move to the next free code, so check-in can never
  // record one student's attendance against another.
  const seenCodes = new Set();
  let highestCode = 1000;
  for (const student of db.students || []) {
    const match = String(student.code || '').match(/^S-(\d+)$/);
    if (match) highestCode = Math.max(highestCode, Number(match[1]));
  }
  for (const student of db.students || []) {
    const code = String(student.code || '').toUpperCase();
    if (/^S-\d+$/.test(code) && !seenCodes.has(code)) {
      seenCodes.add(code);
      continue;
    }
    highestCode += 1;
    while (seenCodes.has(`S-${highestCode}`)) highestCode += 1;
    student.code = `S-${highestCode}`;
    seenCodes.add(student.code.toUpperCase());
    changed = true;
  }

  for (const course of db.courses || []) {
    if (course.centerSharePercent === undefined) {
      course.centerSharePercent = 30;
      changed = true;
    }
    // Seats arrived with the secretary's course-request decision. An older
    // database gets a generous default so nothing is blocked by the upgrade.
    if (course.capacity === undefined || course.capacity === null || course.capacity === '') {
      course.capacity = 20;
      changed = true;
    }
  }

  return changed;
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



