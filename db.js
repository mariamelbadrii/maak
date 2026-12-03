'use strict';
// Opens the SQLite database and applies schema.sql.

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
const DEFAULT_FILE = path.join(__dirname, 'data', 'maak.db');

function open(file = DEFAULT_FILE) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('foreign_keys = ON');
  if (file !== ':memory:') db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);
  return db;
}

function isEmpty(db) {
  return db.prepare('SELECT COUNT(*) AS n FROM clinic').get().n === 0;
}

module.exports = { open, isEmpty, DEFAULT_FILE };
