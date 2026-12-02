import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const TASKS = ['story', 'forum', 'schedule', 'memory', 'embedding', 'image'];
export function openStore(dir = path.resolve(process.env.DATA_DIR || './data')) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dir, 'universe.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  db.exec(`CREATE TABLE IF NOT EXISTS worlds(id TEXT PRIMARY KEY, version INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS saves(id TEXT PRIMARY KEY, world_id TEXT NOT NULL REFERENCES worlds(id), name TEXT NOT NULL, clock TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY, save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE, request_id TEXT NOT NULL, revision INTEGER NOT NULL, input TEXT NOT NULL, narrative TEXT NOT NULL, choices TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, UNIQUE(save_id,request_id));
    CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE, turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE, start TEXT NOT NULL, end TEXT NOT NULL, actors TEXT NOT NULL, summary TEXT NOT NULL, visibility TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE, turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE, event_id TEXT REFERENCES events(id), category TEXT NOT NULL, text TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS disclosures(id TEXT PRIMARY KEY, save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE, event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE, public_at TEXT NOT NULL, summary TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS facts(id TEXT PRIMARY KEY, save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE, kind TEXT NOT NULL, owner TEXT, date TEXT, text TEXT NOT NULL, source_event TEXT REFERENCES events(id), data TEXT NOT NULL DEFAULT '{}');
    CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(id UNINDEXED, save_id UNINDEXED, text);
    CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY, save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE, author_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, published_at TEXT NOT NULL, generated_at TEXT NOT NULL, cp_tags TEXT NOT NULL, disclosure_ids TEXT NOT NULL, query_key TEXT);
    CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(id UNINDEXED, save_id UNINDEXED, title, body);
    CREATE TABLE IF NOT EXISTS comments(id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE, author_id TEXT NOT NULL, body TEXT NOT NULL, published_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bookmarks(save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE, post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE, PRIMARY KEY(save_id,post_id));
    CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, name TEXT NOT NULL, adapter TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL, secret TEXT, enabled INTEGER NOT NULL DEFAULT 1, allow_local INTEGER NOT NULL DEFAULT 0, timeout_ms INTEGER NOT NULL DEFAULT 30000, max_output INTEGER NOT NULL DEFAULT 1200, price_input REAL, price_output REAL, backup_profile_id TEXT);
    CREATE TABLE IF NOT EXISTS routes(task TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id), daily_budget REAL, monthly_budget REAL, call_budget REAL, context_budget INTEGER NOT NULL DEFAULT 5000, mode TEXT NOT NULL DEFAULT 'balanced');
    CREATE TABLE IF NOT EXISTS usage(id TEXT PRIMARY KEY, task TEXT NOT NULL, profile_id TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cached_tokens INTEGER, estimated_cost REAL, status TEXT NOT NULL, created_at TEXT NOT NULL, request_id TEXT);
    CREATE INDEX IF NOT EXISTS ix_turns_save ON turns(save_id,revision);
    CREATE INDEX IF NOT EXISTS ix_events_save ON events(save_id,start);
    CREATE INDEX IF NOT EXISTS ix_notes_save ON notes(save_id);
    CREATE INDEX IF NOT EXISTS ix_posts_save ON posts(save_id,published_at);`);
  const old = db.prepare('SELECT id FROM profiles WHERE id=?').get('mock');
  if (!old) db.prepare('INSERT INTO profiles(id,name,adapter,base_url,model) VALUES(?,?,?,?,?)').run('mock','本地模拟','mock','','mock');
  for (const task of TASKS) db.prepare('INSERT OR IGNORE INTO routes(task,profile_id) VALUES(?,?)').run(task,'mock');
  const keyPath = path.join(dir, '.masterkey');
  if (!fs.existsSync(keyPath)) fs.writeFileSync(keyPath, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' });
  const secretKey = process.env.APP_SECRET ? crypto.scryptSync(process.env.APP_SECRET, 'little-universe-v1', 32) : fs.readFileSync(keyPath);
  return { db, dir, secretKey };
}
export function encodeSecret(key, value) {
  const iv=crypto.randomBytes(12), cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');
}
export function decodeSecret(key, value) {
  if (!value) return '';
  const data=Buffer.from(value,'base64'), decipher=crypto.createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
  decipher.setAuthTag(data.subarray(12,28));
  return Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString('utf8');
}
export const j = value => JSON.stringify(value);
export const p = value => JSON.parse(value);
export const id = () => crypto.randomUUID();
