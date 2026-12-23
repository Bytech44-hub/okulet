import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloudEnabled, restore } from './cloud.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const dataDir = path.join(ROOT, 'data');
fs.mkdirSync(dataDir, { recursive: true });

// Turso tanımlıysa veritabanı bellekte çalışır ve değişiklikler Turso'ya yazılır (cloud.js).
export const db = new DatabaseSync(cloudEnabled ? ':memory:' : process.env.DB_PATH || path.join(dataDir, 'tahta.db'));

db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS ayarlar(
  id INTEGER PRIMARY KEY,
  anahtar TEXT UNIQUE NOT NULL,
  deger TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ogretmenler(
  id INTEGER PRIMARY KEY,
  ad TEXT UNIQUE NOT NULL,
  brans TEXT NOT NULL DEFAULT '',
  gizli TEXT NOT NULL,            -- internetsiz kod için öğretmene özel anahtar (hex)
  davet TEXT UNIQUE,
  davet_son INTEGER,
  olusturma INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oturumlar(
  id INTEGER PRIMARY KEY,
  token_hash TEXT UNIQUE NOT NULL,
  tur TEXT NOT NULL,              -- ogretmen | yonetici
  sahip_id INTEGER NOT NULL,
  cihaz TEXT NOT NULL DEFAULT '',
  olusturma INTEGER NOT NULL,
  son_kullanim INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS anahtarlar(
  id INTEGER PRIMARY KEY,
  ogretmen_id INTEGER NOT NULL,
  cred_id TEXT UNIQUE NOT NULL,
  pubkey TEXT NOT NULL,           -- SPKI, base64url
  alg INTEGER NOT NULL,
  sayac INTEGER NOT NULL DEFAULT 0,
  olusturma INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tahtalar(
  id INTEGER PRIMARY KEY,
  ad TEXT UNIQUE NOT NULL,
  sinif TEXT NOT NULL DEFAULT '',
  kurulum TEXT UNIQUE,
  kurulum_son INTEGER,
  token_hash TEXT UNIQUE,
  kurulu INTEGER NOT NULL DEFAULT 0,
  olusturma INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS zil(
  id INTEGER PRIMARY KEY,
  ders_no INTEGER UNIQUE NOT NULL,
  bas TEXT NOT NULL,
  bit TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS program(
  id INTEGER PRIMARY KEY,
  sinif TEXT NOT NULL,
  gun INTEGER NOT NULL,           -- 1 = Pazartesi ... 7 = Pazar
  ders_no INTEGER NOT NULL,
  ders TEXT NOT NULL,
  ogretmen_ad TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_program_ogr ON program(ogretmen_ad, gun);
CREATE INDEX IF NOT EXISTS ix_program_sinif ON program(sinif, gun);
CREATE TABLE IF NOT EXISTS gunluk(
  id INTEGER PRIMARY KEY,
  zaman INTEGER NOT NULL,
  tahta_id INTEGER,
  ogretmen_id INTEGER,
  olay TEXT NOT NULL,
  yontem TEXT NOT NULL DEFAULT '',
  ayrinti TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_gunluk_zaman ON gunluk(zaman);
`);

/** Turso'dan yükleme bitince çözülür; sunucu bundan önce istek kabul etmez. */
export const hazir = cloudEnabled ? restore(db) : Promise.resolve();
