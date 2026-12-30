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
  olusturma INTEGER NOT NULL,
  tur TEXT NOT NULL DEFAULT 'ogretmen',   -- ogretmen | ortak (başka okulun tek hesabı)
  saat_bas TEXT,                          -- ortak hesap yalnızca bu saatler arasında açabilir
  saat_bit TEXT,
  bilisim INTEGER NOT NULL DEFAULT 0      -- arıza bildirimlerini görür ve kapatır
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
  oturum_id INTEGER,              -- Face ID kaydı cihaza (oturuma) bağlıdır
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
CREATE TABLE IF NOT EXISTS birlesik(  -- programda tek ad altında geçen grup dersi öğretmenleri ("A.KAYA - Z.BAĞCI")
  id INTEGER PRIMARY KEY,
  birlesik_ad TEXT NOT NULL,      -- program.ogretmen_ad
  ogretmen_ad TEXT NOT NULL,      -- gerçek öğretmen (ogretmenler.ad)
  UNIQUE(birlesik_ad, ogretmen_ad)
);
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
CREATE TABLE IF NOT EXISTS ogrenciler(
  id INTEGER PRIMARY KEY,
  sinif TEXT NOT NULL,
  no INTEGER,
  ad TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_ogrenci_sinif ON ogrenciler(sinif);
CREATE TABLE IF NOT EXISTS yoklama(
  id INTEGER PRIMARY KEY,
  tarih TEXT NOT NULL,            -- YYYY-MM-DD (Türkiye)
  sinif TEXT NOT NULL,
  ders_no INTEGER NOT NULL,
  ogretmen_id INTEGER,
  kisi TEXT NOT NULL DEFAULT '',  -- ortak hesapta yoklamayı alanın adı
  yoklar TEXT NOT NULL DEFAULT '[]', -- gelmeyen öğrenci kimlikleri (JSON)
  zaman INTEGER NOT NULL,
  UNIQUE(tarih, sinif, ders_no)
);
CREATE TABLE IF NOT EXISTS degisiklik(
  id INTEGER PRIMARY KEY,
  tarih TEXT NOT NULL,
  sinif TEXT NOT NULL,
  ders_no INTEGER NOT NULL,
  ogretmen_ad TEXT NOT NULL,      -- derse girecek öğretmen
  eski_ad TEXT NOT NULL DEFAULT '',
  aciklama TEXT NOT NULL DEFAULT '',
  olusturma INTEGER NOT NULL,
  UNIQUE(tarih, sinif, ders_no)
);
CREATE TABLE IF NOT EXISTS ariza(
  id INTEGER PRIMARY KEY,
  tahta_id INTEGER,
  ogretmen_id INTEGER,
  kisi TEXT NOT NULL DEFAULT '',
  tur TEXT NOT NULL,
  aciklama TEXT NOT NULL DEFAULT '',
  durum TEXT NOT NULL DEFAULT 'acik',   -- acik | cozuldu
  zaman INTEGER NOT NULL,
  cozum_zaman INTEGER,
  cozen TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS push_abone(
  id INTEGER PRIMARY KEY,
  oturum_id INTEGER NOT NULL,     -- bildirim cihaza (oturuma) bağlıdır
  endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  dk INTEGER NOT NULL DEFAULT 5,  -- dersten kaç dakika önce hatırlatılır
  olusturma INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kisayollar(  -- öğretmenin tek dokunuşla tahtada açtığı adresler
  id INTEGER PRIMARY KEY,
  ad TEXT NOT NULL,
  url TEXT UNIQUE NOT NULL,
  olusturma INTEGER NOT NULL
);
`);

// Eski yerel veritabanları için eksik kolonları ekle
for (const [tablo, kolon, tanim] of [['ogretmenler', 'tur', "TEXT NOT NULL DEFAULT 'ogretmen'"], ['ogretmenler', 'saat_bas', 'TEXT'], ['ogretmenler', 'saat_bit', 'TEXT'], ['anahtarlar', 'oturum_id', 'INTEGER'], ['ogretmenler', 'bilisim', 'INTEGER NOT NULL DEFAULT 0']]) {
  if (!db.prepare(`PRAGMA table_info(${tablo})`).all().some(c => c.name === kolon)) db.exec(`ALTER TABLE ${tablo} ADD COLUMN ${kolon} ${tanim}`);
}

/** Turso'dan yükleme bitince çözülür; sunucu bundan önce istek kabul etmez. */
export const hazir = cloudEnabled ? restore(db) : Promise.resolve();
