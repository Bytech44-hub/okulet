// Tahta Anahtarı sunucusu: öğretmen uygulaması, yönetim paneli ve Pardus tahta ajanları buraya bağlanır.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db, dataDir, hazir } from './db.js';
import { flush } from './cloud.js';
import * as gv from './guvenlik.js';
import * as push from './push.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const AJAN = path.join(ROOT, '..', 'ajan');
const PORT = Number(process.env.PORT) || 8090;
const BEKLEME_MS = 25_000;      // tahtanın uzun yoklama süresi
const CEVRIMICI_MS = 45_000;    // bu süre ses gelmezse tahta çevrimdışı sayılır
const KOMUT_OMRU_MS = 60_000;   // ulaşamayan komut bu süreden sonra çalıştırılmaz

// ---------- yardımcılar ----------
class HttpHata extends Error { constructor(kod, mesaj) { super(mesaj); this.kod = kod; } }
const hata = (kod, mesaj) => { throw new HttpHata(kod, mesaj); };
const simdi = () => Date.now();
const rastgele = (n = 32) => crypto.randomBytes(n).toString('base64url');
const ozet = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const HARFLER = 'ABCDEFGHJKLMNPRSTUVYZ23456789';
const kisaKod = (n = 8) => Array.from(crypto.randomBytes(n), b => HARFLER[b % HARFLER.length]).join('');
const metin = (v, max = 100) => String(v ?? '').trim().slice(0, max);
// X-Forwarded-For'un ilk değerini istemci uydurabilir; Render'ın önündeki Cloudflare CF-Connecting-IP'yi kendisi yazar.
// Yerelde arada vekil sunucu olmadığından başlıklara hiç bakılmaz.
const ipAl = req => String((process.env.RENDER && (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'])) || req.socket.remoteAddress || '').split(',')[0].trim();
const origin = req => `${String(req.headers['x-forwarded-proto'] || 'http').split(',')[0]}://${req.headers.host}`;
const rpId = req => String(req.headers.host || '').replace(/:\d+$/, '');

const ayarAl = (k, v = null) => db.prepare('SELECT deger FROM ayarlar WHERE anahtar = ?').get(k)?.deger ?? v;
const ayarYaz = (k, v) => db.prepare('INSERT INTO ayarlar(anahtar, deger) VALUES(?, ?) ON CONFLICT(anahtar) DO UPDATE SET deger = excluded.deger').run(k, String(v));

function islem(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function gunlukYaz({ tahta_id = null, ogretmen_id = null, olay, yontem = '', ayrinti = '', zaman = simdi() }) {
  db.prepare('INSERT INTO gunluk(zaman, tahta_id, ogretmen_id, olay, yontem, ayrinti) VALUES(?,?,?,?,?,?)')
    .run(zaman, tahta_id, ogretmen_id, metin(olay, 60), metin(yontem, 40), metin(ayrinti, 200));
}

const denemeler = new Map();
function sinirla(anahtar, max, pencere = 600_000) {
  const t = simdi();
  const d = (denemeler.get(anahtar) || []).filter(x => x > t - pencere);
  if (d.length >= max) hata(429, 'Çok fazla deneme yapıldı. Birkaç dakika sonra tekrar deneyin.');
  d.push(t); denemeler.set(anahtar, d);
}

const yeniGizli = () => crypto.randomBytes(20).toString('hex');

function yoneticiSifresi() {
  if (process.env.YONETICI_SIFRESI) return process.env.YONETICI_SIFRESI.trim();
  if (process.env.RENDER) throw new Error('YONETICI_SIFRESI tanımlı değil.');
  const f = path.join(dataDir, 'yonetici_sifresi.txt');
  if (!fs.existsSync(f)) fs.writeFileSync(f, kisaKod(10));
  return fs.readFileSync(f, 'utf8').trim();
}

/** Türkiye saati (UTC+3, yaz saati yok). Sunucu UTC'de çalışsa da doğru gün ve dakikayı verir. */
function trZaman() {
  const d = new Date(simdi() + 3 * 3600e3);
  return { gun: d.getUTCDay() || 7, dk: d.getUTCHours() * 60 + d.getUTCMinutes(), tarih: d.toISOString().slice(0, 10) };
}
/** Ortak hesap için izinli saat aralığında mıyız? (normal öğretmende her zaman evet) */
function saatUygun(ogr) {
  if (ogr.tur !== 'ortak' || !ogr.saat_bas || !ogr.saat_bit) return true;
  const dk = trZaman().dk, dak = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  return dk >= dak(ogr.saat_bas) && dk < dak(ogr.saat_bit);
}
const saatMetni = ogr => (ogr.saat_bas && ogr.saat_bit ? `${ogr.saat_bas}–${ogr.saat_bit}` : '');
const SAAT = /^([01]\d|2[0-3]):[0-5]\d$/;
const zilListesi = () => db.prepare('SELECT ders_no, bas, bit FROM zil ORDER BY ders_no').all();

/** Öğretmen, tahta ya da program değişince tahtalara "verini yenile" denir. */
function veriDegisti() {
  ayarYaz('veri_surumu', simdi());
  for (const c of canli.values()) c.bekleyen?.();
}

// ---------- tahtaların canlı durumu (bellekte) ----------
const canli = new Map();
function cAl(id) {
  let c = canli.get(id);
  if (!c) canli.set(id, c = { sonGorulme: 0, durum: 'kilitli', kilitZamani: null, kuyruk: [], bekleyen: null, olayBekleyenler: new Set(), surum: '', ip: '', acanId: null });
  return c;
}
const cevrimici = c => simdi() - c.sonGorulme < CEVRIMICI_MS;

function tahtaBilgi(t) {
  const c = cAl(t.id), on = cevrimici(c);
  return { id: t.id, ad: t.ad, sinif: t.sinif, kurulu: !!t.kurulu, cevrimici: on, durum: on ? c.durum : 'cevrimdisi', kilit_zamani: on ? c.kilitZamani : null, son_gorulme: c.sonGorulme || null, surum: c.surum, acan_id: on ? c.acanId : null };
}

function komutGonder(id, komut) {
  const c = cAl(id);
  c.kuyruk.push({ ...komut, zaman: simdi() });
  c.bekleyen?.();
}

function komutBekle(c, res) {
  return new Promise(coz => {
    const al = () => c.kuyruk.splice(0).filter(k => simdi() - k.zaman < KOMUT_OMRU_MS);
    if (c.kuyruk.length) return coz(al());
    c.bekleyen?.(); // aynı tahtanın eski bağlantısı kaldıysa onu boşalt
    let bitti = false;
    const birak = () => { bitti = true; clearTimeout(t); if (c.bekleyen === fn) c.bekleyen = null; };
    const fn = () => { if (!bitti) { birak(); coz(al()); } };
    const t = setTimeout(fn, BEKLEME_MS);
    c.bekleyen = fn;
    res.on('close', () => { if (!bitti) birak(); });
  });
}

/** Tahta, verilen kimlikteki komutu işlediğini bildirene kadar bekler. */
function olayBekle(c, komutId, ms) {
  return new Promise(coz => {
    const f = islenen => { if (!islenen.includes(komutId)) return; clearTimeout(t); c.olayBekleyenler.delete(f); coz(true); };
    const t = setTimeout(() => { c.olayBekleyenler.delete(f); coz(false); }, ms);
    c.olayBekleyenler.add(f);
  });
}

function durumGuncelle(c, b, req, olayMi) {
  c.durum = b.durum === 'acik' ? 'acik' : 'kilitli';
  c.kilitZamani = Number(b.kilit_zamani) || null;
  c.acanId = c.durum === 'acik' ? Number(b.acan_id) || null : null;
  c.sonGorulme = simdi();
  c.ip = ipAl(req);
  if (b.surum) c.surum = metin(b.surum, 20);
  const islenen = Array.isArray(b.islenen) ? b.islenen.map(String) : [];
  if (olayMi && islenen.length) for (const f of [...c.olayBekleyenler]) f(islenen);
}

// ---------- oturumlar ----------
function cerezler(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map(s => s.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}
const bearer = req => { const a = String(req.headers.authorization || ''); return a.startsWith('Bearer ') ? a.slice(7) : null; };

function oturum(req, tur) {
  const token = tur === 'yonetici' ? cerezler(req).yo : bearer(req);
  if (!token) hata(401, 'Oturum açılmamış.');
  const o = db.prepare('SELECT * FROM oturumlar WHERE token_hash = ? AND tur = ?').get(ozet(token), tur);
  if (!o) hata(401, tur === 'yonetici' ? 'Oturum süresi doldu.' : 'Bu cihazın eşleşmesi kaldırılmış. Yeni davet koduyla tekrar eşleştirin.');
  if (simdi() - o.son_kullanim > 3600e3) db.prepare('UPDATE oturumlar SET son_kullanim = ? WHERE id = ?').run(simdi(), o.id);
  return o;
}
function ogretmenAl(req) {
  const o = oturum(req, 'ogretmen');
  const ogr = db.prepare('SELECT * FROM ogretmenler WHERE id = ?').get(o.sahip_id);
  if (!ogr) hata(401, 'Hesabınız silinmiş.');
  return { o, ogr };
}
function tahtaAl(req) {
  const token = bearer(req);
  const t = token && db.prepare('SELECT * FROM tahtalar WHERE token_hash = ?').get(ozet(token));
  if (!t) hata(401, 'Tahta kaydı geçersiz. Yönetim panelinden yeni kurulum kodu alın.');
  return t;
}
const yonetici = req => oturum(req, 'yonetici');

// ---------- yollar ----------
const yollar = [];
const yol = (yontem, desen, isleyici, secenek = {}) => yollar.push({ yontem, desen: new RegExp('^' + desen.replace(/:(\w+)/g, '(?<$1>\\d+)') + '$'), isleyici, ...secenek });

yol('GET', '/api/saglik', () => ({ ok: true }));

// ===== Öğretmen uygulaması =====
yol('POST', '/api/eslestir', ({ req, b }) => {
  sinirla('eslestir:' + ipAl(req), 10);
  const kod = String(b.davet || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const ogr = kod && db.prepare('SELECT * FROM ogretmenler WHERE davet = ?').get(kod);
  if (!ogr || ogr.davet_son < simdi()) hata(400, 'Davet kodu geçersiz ya da süresi dolmuş. Okul yönetiminden yeni kod isteyin.');
  const ortak = ogr.tur === 'ortak';
  // Ortak hesapta herkes aynı bağlantıyı kullanır; kimin açtığı görünsün diye ad istenir.
  const kisi = metin(b.ad, 60);
  if (ortak && kisi.length < 3) return { ad_gerekli: true, hesap: ogr.ad };
  const cihazAdi = ortak ? kisi : metin(b.cihaz, 120);
  const token = rastgele();
  islem(() => {
    if (!ortak) db.prepare('UPDATE ogretmenler SET davet = NULL, davet_son = NULL WHERE id = ?').run(ogr.id);
    db.prepare('INSERT INTO oturumlar(token_hash, tur, sahip_id, cihaz, olusturma, son_kullanim) VALUES(?,?,?,?,?,?)')
      .run(ozet(token), 'ogretmen', ogr.id, cihazAdi, simdi(), simdi());
    gunlukYaz({ ogretmen_id: ogr.id, olay: 'cihaz eşleşti', ayrinti: cihazAdi });
  });
  return { token };
});

// Öğretmenin kendi adıyla ya da ayrılmış birleşik adla ("A.KAYA - Z.BAĞCI") geçen dersleri; ad ?1'dir.
const DERSI = '(ogretmen_ad = ?1 OR ogretmen_ad IN (SELECT b.birlesik_ad FROM birlesik b WHERE b.ogretmen_ad = ?1))';

yol('GET', '/api/ben', ({ req }) => {
  const { o, ogr } = ogretmenAl(req);
  const z = trZaman(), zil = zilListesi(), zm = new Map(zil.map(r => [r.ders_no, r]));
  const tahtalar = db.prepare('SELECT * FROM tahtalar ORDER BY ad').all();
  const sinifTahta = new Map(tahtalar.map(t => [t.sinif, t.id]));
  const hafta = db.prepare(`SELECT gun, ders_no, sinif, ders FROM program WHERE ${DERSI} ORDER BY gun, ders_no`).all(ogr.ad)
    .map(r => ({ ...r, bas: zm.get(r.ders_no)?.bas || '', bit: zm.get(r.ders_no)?.bit || '', tahta_id: sinifTahta.get(r.sinif) ?? null }));
  return {
    ogretmen: { id: ogr.id, ad: ogr.ad, brans: ogr.brans, tur: ogr.tur, kisi: ogr.tur === 'ortak' ? o.cihaz : null, saat: saatMetni(ogr), saat_uygun: saatUygun(ogr) },
    gizli: ogr.gizli,
    anahtar_sayisi: db.prepare('SELECT COUNT(*) n FROM anahtarlar WHERE oturum_id = ?').get(o.id).n,
    okul: ayarAl('okul_adi', 'Okulum'),
    zaman: { ...z, ms: simdi() },
    hafta,
    tahtalar: tahtalar.map(tahtaBilgi),
    zil,
    bugun: bugunDersleri(ogr, zm, sinifTahta),
    degisiklikler: db.prepare('SELECT tarih, sinif, ders_no, eski_ad, aciklama FROM degisiklik WHERE ogretmen_ad = ? AND tarih >= ? ORDER BY tarih, ders_no LIMIT 20').all(ogr.ad, z.tarih),
    bilisim: !!ogr.bilisim,
    bildirim_dk: db.prepare('SELECT dk FROM push_abone WHERE oturum_id = ? ORDER BY id DESC').get(o.id)?.dk ?? null,
    arizalar: ogr.bilisim ? arizaListesi("WHERE a.durum = 'acik'") : undefined
  };
});

/** Bugünkü dersler: ders değişiklikleri işlenmiş hâli (yerine girilen dersler eklenir, devredilenler işaretlenir). */
function bugunDersleri(ogr, zm, sinifTahta) {
  const z = trZaman();
  const deg = db.prepare('SELECT * FROM degisiklik WHERE tarih = ?').all(z.tarih);
  const bul = (sinif, no) => deg.find(d => d.sinif === sinif && d.ders_no === no);
  const ek = r => ({ ...r, bas: zm.get(r.ders_no)?.bas || '', bit: zm.get(r.ders_no)?.bit || '', tahta_id: sinifTahta.get(r.sinif) ?? null });
  const liste = db.prepare(`SELECT gun, ders_no, sinif, ders FROM program WHERE ${DERSI} AND gun = ?2`).all(ogr.ad, z.gun).map(r => {
    const d = bul(r.sinif, r.ders_no);
    return ek(d && d.ogretmen_ad !== ogr.ad ? { ...r, devredildi: d.ogretmen_ad } : r);
  });
  for (const d of deg.filter(d => d.ogretmen_ad === ogr.ad)) {
    if (liste.some(r => r.sinif === d.sinif && r.ders_no === d.ders_no && !r.devredildi)) continue;
    const p = db.prepare('SELECT ders FROM program WHERE sinif = ? AND gun = ? AND ders_no = ?').get(d.sinif, z.gun, d.ders_no);
    liste.push(ek({ gun: z.gun, ders_no: d.ders_no, sinif: d.sinif, ders: p?.ders || 'Ders', yerine: d.eski_ad || '—', aciklama: d.aciklama }));
  }
  return liste.sort((a, b) => a.ders_no - b.ders_no);
}

function arizaListesi(kosul = '', ...p) {
  return db.prepare(`SELECT a.*, t.ad tahta, o.ad ogretmen FROM ariza a LEFT JOIN tahtalar t ON t.id = a.tahta_id
    LEFT JOIN ogretmenler o ON o.id = a.ogretmen_id ${kosul} ORDER BY a.durum = 'acik' DESC, a.zaman DESC LIMIT 200`).all(...p);
}

yol('POST', '/api/cikis', ({ req }) => {
  const { o } = ogretmenAl(req);
  db.prepare('DELETE FROM anahtarlar WHERE oturum_id = ?').run(o.id);
  db.prepare('DELETE FROM push_abone WHERE oturum_id = ?').run(o.id);
  db.prepare('DELETE FROM oturumlar WHERE id = ?').run(o.id);
  return { ok: true };
});

yol('POST', '/api/anahtar/baslat', ({ req }) => {
  const { o, ogr } = ogretmenAl(req);
  const mevcut = db.prepare('SELECT cred_id FROM anahtarlar WHERE oturum_id = ?').all(o.id);
  const kullanici = ogr.tur === 'ortak' ? `${o.cihaz} (${ogr.ad})` : ogr.ad;
  return {
    challenge: gv.meydanUret('o' + o.id, 'kayit'),
    rp: { name: 'Tahta Anahtarı', id: rpId(req) },
    user: { id: Buffer.from('oturum-' + o.id).toString('base64url'), name: kullanici, displayName: kullanici },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -8 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
    attestation: 'none',
    timeout: 60000,
    excludeCredentials: mevcut.map(a => ({ type: 'public-key', id: a.cred_id }))
  };
});

yol('POST', '/api/anahtar/kaydet', ({ req, b }) => {
  const { o, ogr } = ogretmenAl(req);
  let k;
  try { k = gv.kayitDogrula({ anahtar: 'o' + o.id, origin: origin(req), rpId: rpId(req), yanit: b }); }
  catch (e) { hata(400, e.message); }
  db.prepare('INSERT OR REPLACE INTO anahtarlar(ogretmen_id, oturum_id, cred_id, pubkey, alg, sayac, olusturma) VALUES(?,?,?,?,?,?,?)')
    .run(ogr.id, o.id, k.credId, k.pubkey, k.alg, k.sayac, simdi());
  gunlukYaz({ ogretmen_id: ogr.id, olay: 'Face ID / parmak izi eklendi', ayrinti: ogr.tur === 'ortak' ? o.cihaz : '' });
  return { ok: true };
});

yol('POST', '/api/meydan', ({ req }) => {
  const { o, ogr } = ogretmenAl(req);
  return {
    challenge: gv.meydanUret('o' + o.id, 'giris'),
    rpId: rpId(req),
    allowCredentials: db.prepare('SELECT cred_id FROM anahtarlar WHERE oturum_id = ?').all(o.id).map(a => ({ type: 'public-key', id: a.cred_id })),
    userVerification: 'required',
    timeout: 60000
  };
});

const OLAY_ADI = { ac: 'açıldı', kilitle: 'kilitlendi', uzat: 'süre uzatıldı' };
// Yalnızca yönetim panelinden gönderilebilen komutlar
const YONETICI_OLAY = { ...OLAY_ADI, sunum: 'sunum gönderildi', duyuru: 'duyuru gösterildi', goster: 'bağlantı gösterildi', gosterim_kapat: 'gösterim kapatıldı', kapat: 'kapatma komutu verildi', yeniden: 'yeniden başlatma komutu verildi' };

/** Panelden gelen komutun ek bilgilerini (bağlantı, süre) denetler. */
function komutEki(b) {
  if (!YONETICI_OLAY[b.komut] || b.komut === 'sunum') hata(400, 'Geçersiz komut.');
  if (b.komut === 'duyuru') {
    const m = metin(b.metin, 300);
    if (!m) hata(400, 'Duyuru metni boş olamaz.');
    return { metin: m, sn: Math.min(900, Math.max(5, Math.round(Number(b.sn) || 60))), ses: b.ses !== false, etiket: m.slice(0, 80) };
  }
  if (b.komut !== 'goster') return {};
  const dk = Math.min(180, Math.max(1, Math.round(Number(b.dk) || 10)));
  return { url: baglantiDenetle(b.url).href, dk, tam_ekran: b.tam_ekran !== false };
}

function baglantiDenetle(deger) {
  const url = String(deger || '').trim();
  let u;
  try { u = new URL(url); } catch { hata(400, 'Geçerli bir bağlantı girin (https:// ile başlayan).'); }
  if (!['http:', 'https:'].includes(u.protocol) || url.length > 2000) hata(400, 'Yalnızca http/https bağlantıları gösterilebilir.');
  return u;
}

/** Komutu tahtaya iletir ve tahtanın yanıtını en çok 8 sn bekler. */
async function komutIlet(t, komut, ogretmen, yontem, kisi = '', ek = {}) {
  const c = cAl(t.id);
  const ad = YONETICI_OLAY[komut];
  if (!cevrimici(c)) {
    gunlukYaz({ tahta_id: t.id, ogretmen_id: ogretmen?.id, olay: 'ulaşılamadı', yontem, ayrinti: [ad, kisi].filter(Boolean).join(' · ') });
    hata(409, 'Tahta şu an çevrimdışı. "İnternetsiz kod" ile açabilirsiniz.');
  }
  const id = rastgele(8);
  const bekle = olayBekle(c, id, 8000);
  komutGonder(t.id, { dk: komut === 'uzat' ? 15 : undefined, ...ek, id, komut, ogretmen: kisi || ogretmen?.ad || 'Yönetici', ogretmen_id: ogretmen?.id ?? null });
  const ulasti = await bekle;
  if (ulasti && ad) gunlukYaz({ tahta_id: t.id, ogretmen_id: ogretmen?.id, olay: ad, yontem, ayrinti: [kisi, ek.etiket ?? ek.url].filter(Boolean).join(' · ') });
  return { ok: ulasti, komut_id: id, tahta: tahtaBilgi(t), mesaj: ulasti ? null : 'Tahta yanıt vermedi, birazdan tekrar deneyin.' };
}

yol('POST', '/api/komut', async ({ req, b }) => {
  const { o, ogr } = ogretmenAl(req);
  const t = db.prepare('SELECT * FROM tahtalar WHERE id = ?').get(Number(b.tahta_id));
  if (!t) hata(404, 'Tahta bulunamadı.');
  if (!OLAY_ADI[b.komut]) hata(400, 'Geçersiz komut.');
  if (b.komut !== 'kilitle' && !saatUygun(ogr)) hata(403, `Bu hesap tahtaları yalnızca ${saatMetni(ogr)} arasında açabilir.`);
  let yontem = 'uygulama';
  if (b.komut === 'ac') {
    // açık tahtayı "yeniden açmak" araç yetkisini sessizce devralırdı; önce kilitlenmesi gerekir
    const c = cAl(t.id);
    if (cevrimici(c) && c.durum === 'acik' && c.acanId && c.acanId !== ogr.id) hata(409, 'Bu tahtayı başka bir öğretmen açtı. Kullanmak için önce kilitleyin, sonra kendiniz açın.');
    const anahtarlar = db.prepare('SELECT * FROM anahtarlar WHERE oturum_id = ?').all(o.id);
    if (anahtarlar.length) {
      if (!b.dogrulama) hata(403, 'BIYOMETRIK_GEREKLI');
      const kayit = anahtarlar.find(a => a.cred_id === b.dogrulama.id);
      if (!kayit) hata(403, 'Bu cihazın Face ID / parmak izi kaydı bulunamadı. Ayarlar\'dan yeniden ekleyin.');
      try {
        const sayac = gv.girisDogrula({ anahtar: 'o' + o.id, origin: origin(req), rpId: rpId(req), yanit: b.dogrulama, kayit });
        db.prepare('UPDATE anahtarlar SET sayac = ? WHERE id = ?').run(sayac, kayit.id);
      } catch (e) { hata(403, e.message); }
      yontem = 'Face ID / parmak izi';
    }
  }
  return komutIlet(t, b.komut, ogr, yontem, ogr.tur === 'ortak' ? o.cihaz : '');
});

// ===== Tahta ajanı =====
yol('POST', '/api/tahta/kur', ({ req, b }) => {
  sinirla('kur:' + ipAl(req), 10);
  const kod = String(b.kod || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const t = kod && db.prepare('SELECT * FROM tahtalar WHERE kurulum = ?').get(kod);
  if (!t || t.kurulum_son < simdi()) hata(400, 'Kurulum kodu geçersiz ya da süresi dolmuş.');
  const token = rastgele();
  db.prepare('UPDATE tahtalar SET token_hash = ?, kurulum = NULL, kurulum_son = NULL, kurulu = 1 WHERE id = ?').run(ozet(token), t.id);
  gunlukYaz({ tahta_id: t.id, olay: 'ajan kuruldu', ayrinti: ipAl(req) });
  return { token, tahta: { id: t.id, ad: t.ad, sinif: t.sinif } };
});

function ajanSurumu() {
  try { return fs.readFileSync(path.join(AJAN, 'dist', 'surum.txt'), 'utf8').trim(); } catch { return ''; }
}

yol('GET', '/api/tahta/senkron', ({ req }) => {
  const t = tahtaAl(req);
  return {
    okul: ayarAl('okul_adi', 'Okulum'),
    tahta: { id: t.id, ad: t.ad, sinif: t.sinif },
    zil: zilListesi(),
    program: db.prepare('SELECT gun, ders_no, ders, ogretmen_ad FROM program WHERE sinif = ? ORDER BY gun, ders_no').all(t.sinif),
    // asıl anahtarlar tahtaya hiç gönderilmez, yalnızca bu tahtada geçerli türevleri
    ogretmenler: db.prepare('SELECT id, ad, gizli, saat_bas, saat_bit FROM ogretmenler').all().map(o => ({ ...o, gizli: gv.tahtaGizli(o.gizli, t.id) })),
    acil_gizli: gv.tahtaGizli(ayarAl('acil_gizli'), t.id),
    veri_surumu: ayarAl('veri_surumu', '0'),
    ajan_surumu: ajanSurumu(),
    ayar: enerjiAyar(),
    degisiklik: db.prepare('SELECT tarih, ders_no, ogretmen_ad FROM degisiklik WHERE sinif = ? AND tarih >= ?').all(t.sinif, trZaman().tarih),
    sunucu_zamani: simdi()
  };
});

yol('POST', '/api/tahta/bekle', async ({ req, res, b }) => {
  const t = tahtaAl(req), c = cAl(t.id);
  durumGuncelle(c, b, req, false);
  const senkron = () => String(b.veri_surumu ?? '') !== ayarAl('veri_surumu', '0');
  const komutlar = senkron() ? c.kuyruk.splice(0).filter(k => simdi() - k.zaman < KOMUT_OMRU_MS) : await komutBekle(c, res);
  c.sonGorulme = simdi();
  return { komutlar, senkron: senkron() };
});

yol('POST', '/api/tahta/olay', ({ req, b }) => {
  const t = tahtaAl(req), c = cAl(t.id);
  const olaylar = Array.isArray(b.olaylar) ? b.olaylar.slice(0, 100) : [];
  islem(() => {
    for (const o of olaylar) {
      const ogrId = Number(o.ogretmen_id) || null;
      gunlukYaz({ tahta_id: t.id, ogretmen_id: ogrId, olay: o.olay, yontem: o.yontem, ayrinti: o.ayrinti, zaman: Math.min(Number(o.zaman) || simdi(), simdi()) });
    }
  });
  durumGuncelle(c, b, req, true);
  return { ok: true };
});

// ===== Yönetim paneli =====
yol('POST', '/api/yonetim/giris', ({ req, b }) => {
  sinirla('giris:' + ipAl(req), 8);
  const a = Buffer.from(ozet(b.sifre || '')), e = Buffer.from(ozet(yoneticiSifresi()));
  if (!crypto.timingSafeEqual(a, e)) hata(401, 'Şifre hatalı.');
  const token = rastgele();
  db.prepare('INSERT INTO oturumlar(token_hash, tur, sahip_id, cihaz, olusturma, son_kullanim) VALUES(?,?,?,?,?,?)')
    .run(ozet(token), 'yonetici', 0, metin(req.headers['user-agent'], 120), simdi(), simdi());
  const guvenli = origin(req).startsWith('https') ? '; Secure' : '';
  return { $cerez: `yo=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 86400}${guvenli}`, ok: true };
});

yol('POST', '/api/yonetim/cikis', ({ req }) => {
  const token = cerezler(req).yo;
  if (token) db.prepare("DELETE FROM oturumlar WHERE token_hash = ? AND tur = 'yonetici'").run(ozet(token));
  return { $cerez: 'yo=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0', ok: true };
});

yol('GET', '/api/yonetim/ozet', ({ req }) => {
  yonetici(req);
  const sayi = (sql, id) => db.prepare(sql).get(id).n;
  const ogretmenler = db.prepare("SELECT id, ad, brans, davet, davet_son, tur, saat_bas, saat_bit, bilisim FROM ogretmenler ORDER BY tur = 'ortak' DESC, ad").all().map(o => ({
    ...o,
    davet: o.davet_son > simdi() ? o.davet : null,
    cihazlar: o.tur === 'ortak' ? db.prepare("SELECT id, cihaz, olusturma, son_kullanim FROM oturumlar WHERE tur = 'ogretmen' AND sahip_id = ? ORDER BY cihaz").all(o.id) : undefined,
    cihaz: sayi("SELECT COUNT(*) n FROM oturumlar WHERE tur = 'ogretmen' AND sahip_id = ?", o.id),
    anahtar: sayi('SELECT COUNT(*) n FROM anahtarlar WHERE ogretmen_id = ?', o.id),
    ders: sayi(`SELECT COUNT(*) n FROM program WHERE ${DERSI}`, o.ad)
  }));
  const tahtalar = db.prepare('SELECT * FROM tahtalar ORDER BY ad').all().map(t => ({
    ...tahtaBilgi(t), ip: cAl(t.id).ip, kurulum: t.kurulum_son > simdi() ? t.kurulum : null
  }));
  const gunluk = db.prepare(`SELECT g.*, t.ad tahta, o.ad ogretmen FROM gunluk g
    LEFT JOIN tahtalar t ON t.id = g.tahta_id LEFT JOIN ogretmenler o ON o.id = g.ogretmen_id
    ORDER BY g.zaman DESC LIMIT 200`).all();
  return {
    okul: ayarAl('okul_adi', 'Okulum'), sunucu: origin(req), ajan_surumu: ajanSurumu(),
    ogretmenler, tahtalar, gunluk, zil: zilListesi(),
    enerji: enerjiAyar(),
    arizalar: arizaListesi(),
    kisayollar: kisayolListesi(),
    degisiklikler: db.prepare('SELECT * FROM degisiklik WHERE tarih >= ? ORDER BY tarih, sinif, ders_no').all(trZaman().tarih),
    ogrenci_sayilari: Object.fromEntries(db.prepare('SELECT sinif, COUNT(*) n FROM ogrenciler GROUP BY sinif').all().map(r => [r.sinif, r.n])),
    bugun: trZaman().tarih,
    siniflar: db.prepare('SELECT DISTINCT sinif FROM program ORDER BY sinif').all().map(r => r.sinif)
  };
});

yol('POST', '/api/yonetim/ayar', ({ req, b }) => {
  yonetici(req);
  const ad = metin(b.okul_adi, 80);
  if (!ad) hata(400, 'Okul adı boş olamaz.');
  ayarYaz('okul_adi', ad); veriDegisti();
  return { ok: true };
});

yol('POST', '/api/yonetim/ogretmen', ({ req, b }) => {
  yonetici(req);
  const ad = metin(b.ad, 80).toLocaleUpperCase('tr-TR');
  if (!ad) hata(400, 'Ad boş olamaz.');
  if (db.prepare('SELECT 1 FROM ogretmenler WHERE ad = ?').get(ad)) hata(409, 'Bu adla bir öğretmen zaten var.');
  db.prepare('INSERT INTO ogretmenler(ad, brans, gizli, olusturma) VALUES(?,?,?,?)').run(ad, metin(b.brans, 60), crypto.randomBytes(20).toString('hex'), simdi());
  veriDegisti();
  return { ok: true };
});

yol('POST', '/api/yonetim/ortak', ({ req, b }) => {
  yonetici(req);
  const ad = metin(b.ad, 80).toLocaleUpperCase('tr-TR');
  if (!ad) hata(400, 'Hesap adı boş olamaz.');
  const bas = metin(b.saat_bas, 5), bit = metin(b.saat_bit, 5);
  if ((bas || bit) && !(SAAT.test(bas) && SAAT.test(bit) && bas < bit)) hata(400, 'Saat aralığını SS:DD biçiminde girin (örn. 12:30 – 18:00).');
  if (db.prepare('SELECT 1 FROM ogretmenler WHERE ad = ?').get(ad)) hata(409, 'Bu adla bir hesap zaten var.');
  db.prepare("INSERT INTO ogretmenler(ad, brans, gizli, olusturma, tur, saat_bas, saat_bit) VALUES(?,?,?,?, 'ortak', ?, ?)")
    .run(ad, 'Ortak hesap', crypto.randomBytes(20).toString('hex'), simdi(), bas || null, bit || null);
  veriDegisti();
  return { ok: true };
});

yol('POST', '/api/yonetim/ogretmen/:id/saat', ({ req, b, params }) => {
  yonetici(req);
  const bas = metin(b.saat_bas, 5), bit = metin(b.saat_bit, 5);
  if ((bas || bit) && !(SAAT.test(bas) && SAAT.test(bit) && bas < bit)) hata(400, 'Saat aralığını SS:DD biçiminde girin (örn. 12:30 – 18:00).');
  db.prepare("UPDATE ogretmenler SET saat_bas = ?, saat_bit = ? WHERE id = ? AND tur = 'ortak'").run(bas || null, bit || null, Number(params.id));
  veriDegisti();
  return { ok: true };
});

yol('DELETE', '/api/yonetim/oturum/:id', ({ req, params }) => {
  yonetici(req);
  const o = db.prepare("SELECT * FROM oturumlar WHERE id = ? AND tur = 'ogretmen'").get(Number(params.id));
  if (!o) hata(404, 'Cihaz bulunamadı.');
  islem(() => {
    db.prepare('DELETE FROM anahtarlar WHERE oturum_id = ?').run(o.id);
    db.prepare('DELETE FROM push_abone WHERE oturum_id = ?').run(o.id);
    db.prepare('DELETE FROM oturumlar WHERE id = ?').run(o.id);
    // kaldırılan cihaz bildiği anahtarla kod üretemesin, eski davetle geri dönemesin
    db.prepare('UPDATE ogretmenler SET gizli = ?, davet = NULL, davet_son = NULL WHERE id = ?').run(yeniGizli(), o.sahip_id);
    gunlukYaz({ ogretmen_id: o.sahip_id, olay: 'cihaz kaldırıldı', yontem: 'yönetici', ayrinti: o.cihaz });
  });
  veriDegisti();
  return { ok: true };
});

yol('POST', '/api/yonetim/ogretmen/:id/davet', ({ req, params }) => {
  yonetici(req);
  const ogr = db.prepare('SELECT * FROM ogretmenler WHERE id = ?').get(Number(params.id));
  if (!ogr) hata(404, 'Öğretmen bulunamadı.');
  const kod = kisaKod(8), gun = ogr.tur === 'ortak' ? 365 : 7;
  db.prepare('UPDATE ogretmenler SET davet = ?, davet_son = ? WHERE id = ?').run(kod, simdi() + gun * 86400e3, ogr.id);
  return { davet: kod, link: `${origin(req)}/#davet=${kod}`, ortak: ogr.tur === 'ortak' };
});

yol('POST', '/api/yonetim/ogretmen/:id/sifirla', ({ req, params }) => {
  yonetici(req);
  const id = Number(params.id);
  islem(() => {
    aboneSil(id);
    db.prepare("DELETE FROM oturumlar WHERE tur = 'ogretmen' AND sahip_id = ?").run(id);
    db.prepare('DELETE FROM anahtarlar WHERE ogretmen_id = ?').run(id);
    db.prepare('UPDATE ogretmenler SET gizli = ?, davet = NULL, davet_son = NULL WHERE id = ?').run(yeniGizli(), id);
    gunlukYaz({ ogretmen_id: id, olay: 'cihazları sıfırlandı', yontem: 'yönetici' });
  });
  veriDegisti();
  return { ok: true };
});

function ogretmenSil(id) {
  aboneSil(id);
  db.prepare("DELETE FROM oturumlar WHERE tur = 'ogretmen' AND sahip_id = ?").run(id);
  db.prepare('DELETE FROM anahtarlar WHERE ogretmen_id = ?').run(id);
  db.prepare('DELETE FROM birlesik WHERE ogretmen_ad = (SELECT ad FROM ogretmenler WHERE id = ?)').run(id);
  db.prepare('DELETE FROM ogretmenler WHERE id = ?').run(id);
}

/** Programda tek ad altında geçen öğretmenleri ayırır: dersler her birinde görünür, birleşik kayıt silinir. */
yol('POST', '/api/yonetim/ogretmen/:id/ayir', ({ req, params, b }) => {
  yonetici(req);
  const ogr = db.prepare("SELECT * FROM ogretmenler WHERE id = ? AND tur = 'ogretmen'").get(Number(params.id));
  if (!ogr) hata(404, 'Öğretmen bulunamadı.');
  const adlar = [...new Set((Array.isArray(b.adlar) ? b.adlar : []).map(a => metin(a, 80).toLocaleUpperCase('tr-TR')).filter(Boolean))];
  if (adlar.length < 2 || adlar.length > 10) hata(400, 'En az iki farklı öğretmen adı girin.');
  if (adlar.includes(ogr.ad)) hata(400, 'Birleşik adı değil, öğretmenlerin kendi adlarını girin.');
  for (const ad of adlar) if (db.prepare("SELECT 1 FROM ogretmenler WHERE ad = ? AND tur = 'ortak'").get(ad)) hata(409, `${ad} bir ortak hesap adı.`);
  const brans = ogr.brans || db.prepare('SELECT ders FROM program WHERE ogretmen_ad = ? GROUP BY ders ORDER BY COUNT(*) DESC').get(ogr.ad)?.ders || '';
  let yeni = 0;
  islem(() => {
    for (const ad of adlar) {
      if (!db.prepare('SELECT 1 FROM ogretmenler WHERE ad = ?').get(ad)) {
        db.prepare('INSERT INTO ogretmenler(ad, brans, gizli, olusturma) VALUES(?,?,?,?)').run(ad, metin(brans, 60), crypto.randomBytes(20).toString('hex'), simdi());
        yeni++;
      }
      db.prepare('INSERT OR IGNORE INTO birlesik(birlesik_ad, ogretmen_ad) VALUES(?,?)').run(ogr.ad, ad);
    }
    ogretmenSil(ogr.id);
    gunlukYaz({ olay: 'öğretmen ayrıldı', yontem: 'yönetici', ayrinti: `${ogr.ad} → ${adlar.join(', ')}` });
  });
  veriDegisti();
  return { ok: true, yeni };
});

yol('DELETE', '/api/yonetim/ogretmen/:id', ({ req, params }) => {
  yonetici(req);
  islem(() => ogretmenSil(Number(params.id)));
  veriDegisti();
  return { ok: true };
});

yol('POST', '/api/yonetim/tahta', ({ req, b }) => {
  yonetici(req);
  const ad = metin(b.ad, 40), sinif = metin(b.sinif ?? b.ad, 40);
  if (!ad) hata(400, 'Tahta adı boş olamaz.');
  if (db.prepare('SELECT 1 FROM tahtalar WHERE ad = ?').get(ad)) hata(409, 'Bu adla bir tahta zaten var.');
  db.prepare('INSERT INTO tahtalar(ad, sinif, olusturma) VALUES(?,?,?)').run(ad, sinif, simdi());
  veriDegisti();
  return { ok: true };
});

yol('POST', '/api/yonetim/tahta/:id/kurulum', ({ req, params }) => {
  yonetici(req);
  const kod = kisaKod(8);
  const r = db.prepare('UPDATE tahtalar SET kurulum = ?, kurulum_son = ? WHERE id = ?').run(kod, simdi() + 2 * 86400e3, Number(params.id));
  if (!r.changes) hata(404, 'Tahta bulunamadı.');
  return { kod, komut: `wget -qO- ${origin(req)}/kur.sh | bash -s ${kod}` };
});

yol('DELETE', '/api/yonetim/tahta/:id', ({ req, params }) => {
  yonetici(req);
  db.prepare('DELETE FROM tahtalar WHERE id = ?').run(Number(params.id));
  canli.delete(Number(params.id));
  veriDegisti();
  return { ok: true };
});

yol('POST', '/api/yonetim/tahta/:id/komut', async ({ req, params, b }) => {
  yonetici(req);
  const t = db.prepare('SELECT * FROM tahtalar WHERE id = ?').get(Number(params.id));
  if (!t) hata(404, 'Tahta bulunamadı.');
  return komutIlet(t, b.komut, null, 'yönetici', '', komutEki(b));
});

// Birden çok tahtaya aynı anda: tümünü aç/kilitle, bağlantı göster, bilgisayarları kapat...
yol('POST', '/api/yonetim/toplu', async ({ req, b }) => {
  yonetici(req);
  const ek = komutEki(b);
  const secili = Array.isArray(b.tahta_ids) ? new Set(b.tahta_ids.map(Number)) : null;
  const hepsi = db.prepare('SELECT * FROM tahtalar WHERE kurulu = 1 ORDER BY ad').all().filter(t => !secili || secili.has(t.id));
  const hedef = hepsi.filter(t => cevrimici(cAl(t.id)));
  const sonuc = await Promise.all(hedef.map(t => komutIlet(t, b.komut, null, 'yönetici · toplu', '', ek).catch(() => ({ ok: false }))));
  const basarili = sonuc.filter(r => r.ok).length;
  return { ok: true, toplam: hepsi.length, basarili, yanitsiz: hedef.length - basarili, cevrimdisi: hepsi.length - hedef.length };
});

yol('POST', '/api/yonetim/acil-kod', ({ req, b }) => {
  yonetici(req);
  const nonce = String(b.nonce || '').replace(/\D/g, '');
  if (nonce.length !== 6) hata(400, 'Tahtadaki 6 haneli sayıyı girin.');
  if (!db.prepare('SELECT 1 FROM tahtalar WHERE id = ?').get(Number(b.tahta_id))) hata(404, 'Tahta bulunamadı.');
  gunlukYaz({ tahta_id: Number(b.tahta_id), olay: 'acil kod üretildi', yontem: 'yönetici' });
  return { kod: gv.kodHesapla(gv.tahtaGizli(ayarAl('acil_gizli'), Number(b.tahta_id)), Number(b.tahta_id), nonce) };
});

const GUN_NO = { 'pazartesi': 1, 'salı': 2, 'çarşamba': 3, 'perşembe': 4, 'cuma': 5, 'cumartesi': 6, 'pazar': 7 };
const saatAyikla = s => (String(s).match(/(\d{1,2})[:.](\d{2})\s*-\s*(\d{1,2})[:.](\d{2})/) || []).slice(1).map(x => x.padStart(2, '0'));

/** Dijital pano yedeğinden (bellTimes, schedule, teacherInfo) zil saatlerini, programı ve öğretmenleri alır. */
yol('POST', '/api/yonetim/ice-aktar', ({ req, b }) => {
  yonetici(req);
  const zil = Object.entries(b.bellTimes || {}).map(([no, s]) => { const p = saatAyikla(s); return p.length === 4 && { no: Number(no), bas: `${p[0]}:${p[1]}`, bit: `${p[2]}:${p[3]}` }; }).filter(Boolean);
  const satirlar = [];
  for (const [sinif, dersler] of Object.entries(b.schedule || {})) {
    for (const d of Array.isArray(dersler) ? dersler : []) {
      const gun = GUN_NO[String(d.day || '').toLocaleLowerCase('tr-TR')];
      if (!gun || !Number(d.period) || !d.subject) continue;
      satirlar.push([metin(sinif, 40), gun, Number(d.period), metin(d.subject, 80), metin(d.teacher, 80).toLocaleUpperCase('tr-TR')]);
    }
  }
  if (!zil.length || !satirlar.length) hata(400, 'Dosyada zil saatleri ya da ders programı bulunamadı.');
  const brans = b.teacherInfo || {};
  const sonuc = islem(() => {
    db.exec('DELETE FROM zil; DELETE FROM program');
    for (const z of zil) db.prepare('INSERT INTO zil(ders_no, bas, bit) VALUES(?,?,?)').run(z.no, z.bas, z.bit);
    const ekle = db.prepare('INSERT INTO program(sinif, gun, ders_no, ders, ogretmen_ad) VALUES(?,?,?,?,?)');
    for (const s of satirlar) ekle.run(...s);
    let yeniOgretmen = 0, yeniTahta = 0;
    for (const ad of new Set(satirlar.map(s => s[4]).filter(Boolean))) {
      if (db.prepare('SELECT 1 FROM ogretmenler WHERE ad = ?').get(ad)) continue;
      if (db.prepare('SELECT 1 FROM birlesik WHERE birlesik_ad = ?').get(ad)) continue; // daha önce ayrılmış
      const br = Object.entries(brans).find(([k]) => k.toLocaleUpperCase('tr-TR') === ad)?.[1]?.branch || '';
      db.prepare('INSERT INTO ogretmenler(ad, brans, gizli, olusturma) VALUES(?,?,?,?)').run(ad, metin(br, 60), crypto.randomBytes(20).toString('hex'), simdi());
      yeniOgretmen++;
    }
    if (b.tahtaOlustur) for (const sinif of new Set(satirlar.map(s => s[0]))) {
      if (db.prepare('SELECT 1 FROM tahtalar WHERE sinif = ? OR ad = ?').get(sinif, sinif)) continue;
      db.prepare('INSERT INTO tahtalar(ad, sinif, olusturma) VALUES(?,?,?)').run(sinif, sinif, simdi());
      yeniTahta++;
    }
    return { zil: zil.length, ders: satirlar.length, yeniOgretmen, yeniTahta };
  });
  veriDegisti();
  return sonuc;
});


// ===== Ek özellikler: enerji, sınıf araçları, kamera, ekran görüntüsü, yoklama, arıza, ders değişikliği =====
function enerjiAyar() {
  return { kapanis: ayarAl('kapanis_saati', ''), karartma_dk: Number(ayarAl('karartma_dk', '0')), usb_engel: ayarAl('usb_engel', '0') === '1' };
}

yol('POST', '/api/yonetim/enerji', ({ req, b }) => {
  yonetici(req);
  const kapanis = String(b.kapanis || '');
  if (kapanis && !SAAT.test(kapanis)) hata(400, 'Kapanış saatini SS:DD biçiminde girin.');
  ayarYaz('kapanis_saati', kapanis);
  ayarYaz('karartma_dk', Math.min(240, Math.max(0, Math.round(Number(b.karartma_dk) || 0))));
  ayarYaz('usb_engel', b.usb_engel ? '1' : '0');
  veriDegisti();
  return { ok: true };
});

// ---- tahtadaki "sahne" sayfası: sınıf araçları ve doküman kamerası (bellekte) ----
const sahneler = new Map(), sahneAnahtar = new Map();
function sahneAl(id) {
  let s = sahneler.get(id);
  if (!s) sahneler.set(id, s = { seq: 1, mod: 'araclar', sayac: null, secim: null, secilenler: new Set(), kare: null, kareSeq: 0, token: null, sonGorulme: 0, dinle: new Set(), kareDinle: new Set() });
  return s;
}
const sahneAcik = s => simdi() - s.sonGorulme < 30_000;
const sahneOzet = s => ({ seq: s.seq, mod: s.mod, sayac: s.sayac, secim: s.secim, acik: sahneAcik(s) });
function uyandir(kume) { for (const f of [...kume]) f(); }
function sahneDegisti(s) { s.seq++; uyandir(s.dinle); }
function bekleYa(kume, kosul, ms) {
  if (kosul()) return Promise.resolve();
  return new Promise(coz => {
    const bitir = () => { clearTimeout(t); kume.delete(bitir); coz(); };
    const t = setTimeout(bitir, ms);
    kume.add(bitir);
  });
}

function sahneIslem(t, s, b) {
  const ne = String(b.islem || '');
  if (ne === 'sayac') {
    const dk = Math.min(180, Math.max(0.25, Number(b.dk) || 5));
    s.sayac = { bitis: simdi() + dk * 60000, toplam: dk * 60000 }; s.mod = 'araclar';
  } else if (ne === 'sayac_dur') s.sayac = null;
  else if (ne === 'sec') {
    const liste = db.prepare('SELECT id, no, ad FROM ogrenciler WHERE sinif = ?').all(t.sinif);
    if (!liste.length) hata(400, `${t.sinif} sınıfının öğrenci listesi yüklenmemiş. Okul yönetimine bildirin.`);
    let aday = liste.filter(o => !s.secilenler.has(o.id));
    if (!aday.length) { s.secilenler.clear(); aday = liste; }
    const o = aday[crypto.randomInt(aday.length)];
    s.secilenler.add(o.id);
    s.secim = { ad: o.ad, no: o.no, n: (s.secim?.n || 0) + 1, kalan: aday.length - 1 }; s.mod = 'araclar';
  } else if (ne === 'araclar' || ne === 'kamera') s.mod = ne;
  else hata(400, 'Geçersiz işlem.');
  sahneDegisti(s);
  return { ok: true, sahne: sahneOzet(s) };
}

const kisiAdi = (o, ogr) => (ogr.tur === 'ortak' ? o.cihaz : '');

yol('POST', '/api/ekran/:id', async ({ req, params, b }) => {
  const { o, ogr } = ogretmenAl(req);
  const t = db.prepare('SELECT * FROM tahtalar WHERE id = ?').get(Number(params.id));
  if (!t) hata(404, 'Tahta bulunamadı.');
  const s = sahneAl(t.id), c = cAl(t.id);
  // kilitli ya da çevrimdışı tahtada kalan araç ekranı kapatılabilsin; diğer her işlem izin ister
  if (b.islem !== 'kapat' || (cevrimici(c) && c.durum === 'acik')) tahtaIzni(t.id, ogr);
  if (b.islem === 'ac' || b.islem === 'kamera') {
    s.mod = b.islem === 'kamera' ? 'kamera' : 'araclar';
    if (b.islem === 'kamera') { s.kare = null; s.kareSeq = 0; }
    sahneDegisti(s);
    if (sahneAcik(s) && !b.yeniden) return { ok: true, sahne: sahneOzet(s) };
    if (s.token) sahneAnahtar.delete(s.token);
    s.token = rastgele(18); sahneAnahtar.set(s.token, t.id);
    const r = await komutIlet(t, 'goster', ogr, 'uygulama', kisiAdi(o, ogr), {
      url: `${origin(req)}/sahne#a=${s.token}`, dk: 0, tam_ekran: true, etiket: s.mod === 'kamera' ? 'doküman kamerası' : 'sınıf araçları'
    });
    if (r.ok) s.sonGorulme = simdi(); // sayfa birkaç saniyede açılır
    return { ok: r.ok, mesaj: r.mesaj, sahne: sahneOzet(s) };
  }
  if (b.islem === 'kapat') {
    if (s.token) sahneAnahtar.delete(s.token);
    s.token = null; s.sonGorulme = 0; s.sayac = null; s.kare = null;
    sahneDegisti(s);
    if (cevrimici(c)) await komutIlet(t, 'gosterim_kapat', ogr, 'uygulama', kisiAdi(o, ogr)).catch(() => {});
    return { ok: true, sahne: sahneOzet(s) };
  }
  return sahneIslem(t, s, b);
});

yol('POST', '/api/ekran/:id/kare', ({ req, params, b }) => {
  const { ogr } = ogretmenAl(req);
  tahtaIzni(params.id, ogr);
  const s = sahneler.get(Number(params.id));
  if (!s || !sahneAcik(s)) hata(409, 'Kamera görüntüsü tahtada açık değil.');
  if (!Buffer.isBuffer(b) || b[0] !== 0xff || b[1] !== 0xd8) hata(400, 'Geçersiz görüntü.');
  s.kare = b; s.kareSeq++;
  if (s.mod !== 'kamera') { s.mod = 'kamera'; sahneDegisti(s); }
  uyandir(s.kareDinle);
  return { ok: true };
}, { ham: 1_500_000, kimlik: ogretmenAl });

function sahneToken(query) {
  const id = sahneAnahtar.get(String(query.a || ''));
  const t = id && db.prepare('SELECT * FROM tahtalar WHERE id = ?').get(id);
  if (!t) hata(401, 'Bu ekranın süresi doldu.');
  return { t, s: sahneAl(t.id) };
}

yol('GET', '/api/sahne/durum', async ({ query }) => {
  const { t, s } = sahneToken(query);
  s.sonGorulme = simdi();
  await bekleYa(s.dinle, () => String(s.seq) !== String(query.seq), 20_000);
  if (!sahneAnahtar.has(String(query.a))) hata(401, 'Bu ekranın süresi doldu.'); // kapatılan sahne yeniden "açık" sayılmasın
  s.sonGorulme = simdi();
  return { ...sahneOzet(s), tahta: t.ad, sinif: t.sinif, okul: ayarAl('okul_adi', 'Okulum'), sunucu_zamani: simdi(),
    ogrenci_sayisi: db.prepare('SELECT COUNT(*) n FROM ogrenciler WHERE sinif = ?').get(t.sinif).n };
});

yol('GET', '/api/sahne/kare', async ({ query }) => {
  const { s } = sahneToken(query);
  s.sonGorulme = simdi();
  await bekleYa(s.kareDinle, () => s.kare && String(s.kareSeq) !== String(query.seq), 10_000);
  if (!s.kare || String(s.kareSeq) === String(query.seq)) return { yok: true };
  return { $ham: s.kare, $tur: 'image/jpeg', $baslik: { 'X-Seq': String(s.kareSeq) } };
});

yol('POST', '/api/sahne/islem', ({ query, b }) => {
  const { t, s } = sahneToken(query);
  return sahneIslem(t, s, b);
});

// ---- tahta ekran görüntüsü (notları PDF olarak almak için; bellekte 24 saat) ----
const goruntuler = [];
const goruntuGelen = new Map(), goruntuBekleyen = new Map();
let goruntuNo = 0;
function goruntuTemizle() {
  const sinir = simdi() - 24 * 3600e3;
  while (goruntuler.length && goruntuler[0].zaman < sinir) goruntuler.shift();
  let toplam = goruntuler.reduce((a, g) => a + g.veri.length, 0);
  while (toplam > 150e6 && goruntuler.length) toplam -= goruntuler.shift().veri.length;
}

yol('POST', '/api/tahta/goruntu', ({ req, query, b }) => {
  const t = tahtaAl(req);
  if (!Buffer.isBuffer(b) || b.length < 100) hata(400, 'Görüntü boş.');
  const tur = b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : null;
  if (!tur) hata(400, 'Desteklenmeyen görüntü.');
  const g = { id: ++goruntuNo, tahta_id: t.id, ogretmen_id: Number(query.ogretmen_id) || null, zaman: simdi(), tur, veri: b };
  goruntuler.push(g); goruntuTemizle();
  const k = String(query.k || '');
  if (k) { const f = goruntuBekleyen.get(k); if (f) f(g); else { goruntuGelen.set(k, g); setTimeout(() => goruntuGelen.delete(k), 60_000); } }
  gunlukYaz({ tahta_id: t.id, ogretmen_id: g.ogretmen_id, olay: 'ekran kaydedildi', ayrinti: `${Math.round(b.length / 1024)} KB` });
  return { ok: true, id: g.id };
}, { ham: 8_000_000, kimlik: tahtaAl });

yol('POST', '/api/ekran/:id/goruntu', async ({ req, params }) => {
  const { o, ogr } = ogretmenAl(req);
  const { t } = tahtaIzni(params.id, ogr);
  const r = await komutIlet(t, 'ekran_goruntusu', ogr, 'uygulama', kisiAdi(o, ogr), { ogretmen_id: ogr.id });
  if (!r.ok) return r;
  const g = goruntuGelen.get(r.komut_id) || await new Promise(coz => {
    const z = setTimeout(() => { goruntuBekleyen.delete(r.komut_id); coz(null); }, 20_000);
    goruntuBekleyen.set(r.komut_id, g => { clearTimeout(z); goruntuBekleyen.delete(r.komut_id); coz(g); });
  });
  goruntuGelen.delete(r.komut_id);
  if (!g) return { ok: false, mesaj: 'Tahta ekran görüntüsü gönderemedi. Ajan günlüğüne bakın.' };
  return { ok: true, goruntu: { id: g.id, zaman: g.zaman } };
});

yol('GET', '/api/goruntu/:id', ({ req, params }) => {
  const { ogr } = ogretmenAl(req);
  const g = goruntuler.find(x => x.id === Number(params.id));
  if (!g) hata(404, 'Görüntünün süresi dolmuş (24 saat saklanır).');
  if (g.ogretmen_id && g.ogretmen_id !== ogr.id) hata(403, 'Bu görüntü size ait değil.');
  return { $ham: g.veri, $tur: g.tur };
});

// ---- sınıf sayfası: öğrenciler, yoklama, ekran görüntüleri ----
yol('GET', '/api/sinif/:id', ({ req, params }) => {
  const { ogr } = ogretmenAl(req);
  const t = db.prepare('SELECT * FROM tahtalar WHERE id = ?').get(Number(params.id));
  if (!t) hata(404, 'Tahta bulunamadı.');
  const z = trZaman(), dak = x => { const [h, m] = x.split(':').map(Number); return h * 60 + m; };
  const zil = zilListesi();
  const simdiki = zil.find(r => z.dk >= dak(r.bas) - 10 && z.dk < dak(r.bit) + 5) || null;
  const yoklamalar = Object.fromEntries(db.prepare('SELECT ders_no, yoklar, kisi, ogretmen_id, zaman FROM yoklama WHERE tarih = ? AND sinif = ?').all(z.tarih, t.sinif)
    .map(y => [y.ders_no, { yoklar: JSON.parse(y.yoklar), zaman: y.zaman }]));
  return {
    tahta: tahtaBilgi(t),
    ogrenciler: db.prepare('SELECT id, no, ad FROM ogrenciler WHERE sinif = ? ORDER BY no IS NULL, no, ad').all(t.sinif),
    zil, ders_no: simdiki?.ders_no ?? null, yoklamalar,
    goruntuler: goruntuler.filter(g => g.tahta_id === t.id && g.ogretmen_id === ogr.id).map(g => ({ id: g.id, zaman: g.zaman })),
    sahne: sahneOzet(sahneAl(t.id)),
    kisayollar: kisayolListesi()
  };
});

yol('POST', '/api/yoklama', ({ req, b }) => {
  const { o, ogr } = ogretmenAl(req);
  const t = db.prepare('SELECT * FROM tahtalar WHERE id = ?').get(Number(b.tahta_id));
  if (!t) hata(404, 'Tahta bulunamadı.');
  const dersNo = Number(b.ders_no);
  if (!db.prepare('SELECT 1 FROM zil WHERE ders_no = ?').get(dersNo)) hata(400, 'Ders saatini seçin.');
  const gecerli = new Set(db.prepare('SELECT id FROM ogrenciler WHERE sinif = ?').all(t.sinif).map(r => r.id));
  const yoklar = [...new Set((Array.isArray(b.yoklar) ? b.yoklar : []).map(Number))].filter(id => gecerli.has(id));
  db.prepare(`INSERT INTO yoklama(tarih, sinif, ders_no, ogretmen_id, kisi, yoklar, zaman) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(tarih, sinif, ders_no) DO UPDATE SET ogretmen_id = excluded.ogretmen_id, kisi = excluded.kisi, yoklar = excluded.yoklar, zaman = excluded.zaman`)
    .run(trZaman().tarih, t.sinif, dersNo, ogr.id, kisiAdi(o, ogr), JSON.stringify(yoklar), simdi());
  return { ok: true, yok: yoklar.length, mevcut: gecerli.size - yoklar.length };
});

const ARIZA_TURLERI = ['Tahta açılmıyor', 'Dokunmatik çalışmıyor', 'Ses yok', 'Görüntü yok', 'İnternet yok', 'Kalem / silgi', 'Diğer'];
yol('POST', '/api/ariza', ({ req, b }) => {
  const { o, ogr } = ogretmenAl(req);
  sinirla('ariza:' + ogr.id, 20, 3600e3);
  const tur = ARIZA_TURLERI.includes(b.tur) ? b.tur : 'Diğer';
  const t = b.tahta_id ? db.prepare('SELECT id FROM tahtalar WHERE id = ?').get(Number(b.tahta_id)) : null;
  db.prepare('INSERT INTO ariza(tahta_id, ogretmen_id, kisi, tur, aciklama, zaman) VALUES(?,?,?,?,?,?)')
    .run(t?.id ?? null, ogr.id, kisiAdi(o, ogr), tur, metin(b.aciklama, 500), simdi());
  return { ok: true };
});

yol('POST', '/api/ariza/:id/coz', ({ req, params }) => {
  const { o, ogr } = ogretmenAl(req);
  if (!ogr.bilisim) hata(403, 'Arızaları yalnızca bilişim sorumlusu kapatabilir.');
  db.prepare("UPDATE ariza SET durum = 'cozuldu', cozum_zaman = ?, cozen = ? WHERE id = ?").run(simdi(), kisiAdi(o, ogr) || ogr.ad, Number(params.id));
  return { ok: true };
});

// ---- yönetim: öğrenciler, yoklama, arıza, ders değişikliği, bilişim sorumlusu ----
/** e-Okul'dan kopyalanan ya da "No Ad Soyad" satırlarını okur. */
function ogrenciSatirlari(metinler) {
  const liste = [];
  for (const satir of String(metinler || '').split(/\r?\n/)) {
    const p = satir.split(/\t|\s{2,}|;|,/).map(x => x.trim()).filter(Boolean);
    if (!p.length) continue;
    let parca = p.length === 1 ? p[0].split(/\s+/) : p;
    let no = null;
    if (/^\d+$/.test(parca[0])) { no = Number(parca[0]); parca = parca.slice(1); }
    if (/^\d+$/.test(parca[0] || '')) { no = Number(parca[0]); parca = parca.slice(1); } // sıra no + okul no
    const ad = parca.join(' ').replace(/\s+/g, ' ').trim();
    const baslikMi = no === null && /(^|[^a-zçğıöşü])(adı|soyadı|ad soyad|numara|no|öğrenci|sıra)([^a-zçğıöşü]|$)/.test(ad.toLocaleLowerCase('tr-TR'));
    if (ad.length >= 2 && !baslikMi) liste.push({ no, ad: ad.slice(0, 80) });
  }
  return liste;
}

yol('POST', '/api/yonetim/ogrenciler', ({ req, b }) => {
  yonetici(req);
  const sinif = metin(b.sinif, 40);
  if (!sinif) hata(400, 'Sınıf seçin.');
  const liste = ogrenciSatirlari(b.metin);
  if (!liste.length && !b.temizle) hata(400, 'Listede öğrenci bulunamadı. Her satıra "numara ad soyad" yazın.');
  islem(() => {
    db.prepare('DELETE FROM ogrenciler WHERE sinif = ?').run(sinif);
    const ekle = db.prepare('INSERT INTO ogrenciler(sinif, no, ad) VALUES(?,?,?)');
    for (const o of liste) ekle.run(sinif, o.no, o.ad);
  });
  return { ok: true, sayi: liste.length };
});

yol('GET', '/api/yonetim/ogrenciler', ({ req, query }) => {
  yonetici(req);
  return { ogrenciler: db.prepare('SELECT no, ad FROM ogrenciler WHERE sinif = ? ORDER BY no IS NULL, no, ad').all(metin(query.sinif, 40)) };
});

yol('GET', '/api/yonetim/yoklama', ({ req, query }) => {
  yonetici(req);
  const tarih = /^\d{4}-\d{2}-\d{2}$/.test(query.tarih || '') ? query.tarih : trZaman().tarih;
  const adlar = new Map(db.prepare('SELECT id, ad, no FROM ogrenciler').all().map(o => [o.id, o]));
  const satirlar = db.prepare(`SELECT y.*, o.ad ogretmen FROM yoklama y LEFT JOIN ogretmenler o ON o.id = y.ogretmen_id
    WHERE y.tarih = ? ORDER BY y.sinif, y.ders_no`).all(tarih).map(y => ({
    sinif: y.sinif, ders_no: y.ders_no, ogretmen: y.kisi || y.ogretmen || '', zaman: y.zaman,
    yoklar: JSON.parse(y.yoklar).map(id => adlar.get(id)).filter(Boolean).map(o => (o.no ? o.no + ' ' : '') + o.ad),
    mevcut: db.prepare('SELECT COUNT(*) n FROM ogrenciler WHERE sinif = ?').get(y.sinif).n - JSON.parse(y.yoklar).length
  }));
  return { tarih, satirlar };
});

yol('POST', '/api/yonetim/ariza/:id/coz', ({ req, params }) => {
  yonetici(req);
  db.prepare("UPDATE ariza SET durum = 'cozuldu', cozum_zaman = ?, cozen = 'Yönetici' WHERE id = ?").run(simdi(), Number(params.id));
  return { ok: true };
});
yol('DELETE', '/api/yonetim/ariza/:id', ({ req, params }) => {
  yonetici(req);
  db.prepare('DELETE FROM ariza WHERE id = ?').run(Number(params.id));
  return { ok: true };
});

yol('POST', '/api/yonetim/ogretmen/:id/bilisim', ({ req, params, b }) => {
  yonetici(req);
  db.prepare('UPDATE ogretmenler SET bilisim = ? WHERE id = ?').run(b.bilisim ? 1 : 0, Number(params.id));
  return { ok: true };
});

yol('POST', '/api/yonetim/degisiklik', ({ req, b }) => {
  yonetici(req);
  const tarih = String(b.tarih || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih) || tarih < trZaman().tarih) hata(400, 'Bugün ya da ileri bir tarih seçin.');
  const sinif = metin(b.sinif, 40), dersNo = Number(b.ders_no);
  const ogr = db.prepare("SELECT ad FROM ogretmenler WHERE ad = ? AND tur = 'ogretmen'").get(metin(b.ogretmen_ad, 80).toLocaleUpperCase('tr-TR'));
  if (!sinif || !dersNo) hata(400, 'Sınıf ve ders saatini seçin.');
  if (!ogr) hata(400, 'Derse girecek öğretmeni listeden seçin.');
  const gun = new Date(tarih + 'T12:00:00Z').getUTCDay() || 7;
  const eski = db.prepare('SELECT ogretmen_ad FROM program WHERE sinif = ? AND gun = ? AND ders_no = ?').get(sinif, gun, dersNo)?.ogretmen_ad || '';
  if (eski === ogr.ad || db.prepare('SELECT 1 FROM birlesik WHERE birlesik_ad = ? AND ogretmen_ad = ?').get(eski, ogr.ad)) hata(400, 'Bu ders zaten o öğretmenin.');
  db.prepare(`INSERT INTO degisiklik(tarih, sinif, ders_no, ogretmen_ad, eski_ad, aciklama, olusturma) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(tarih, sinif, ders_no) DO UPDATE SET ogretmen_ad = excluded.ogretmen_ad, eski_ad = excluded.eski_ad, aciklama = excluded.aciklama`)
    .run(tarih, sinif, dersNo, ogr.ad, eski, metin(b.aciklama, 120), simdi());
  gunlukYaz({ olay: 'ders değişikliği', yontem: 'yönetici', ayrinti: `${tarih} ${sinif} ${dersNo}. ders: ${eski || '—'} → ${ogr.ad}` });
  veriDegisti();
  return { ok: true, eski_ad: eski };
});

yol('DELETE', '/api/yonetim/degisiklik/:id', ({ req, params }) => {
  yonetici(req);
  db.prepare('DELETE FROM degisiklik WHERE id = ?').run(Number(params.id));
  veriDegisti();
  return { ok: true };
});

// ===== Aşama 3: ders hatırlatma bildirimi, sunum gönderme, kumanda, canlı önizleme =====
function aboneSil(ogretmenId) {
  db.prepare("DELETE FROM push_abone WHERE oturum_id IN (SELECT id FROM oturumlar WHERE tur = 'ogretmen' AND sahip_id = ?)").run(ogretmenId);
}
const vapidBilgi = () => ({ ozel: ayarAl('vapid_ozel'), acik: ayarAl('vapid_acik'), konu: ayarAl('sunucu_adresi', 'https://tahta-anahtari.onrender.com') });
const HATIRLATMA_DK = [3, 5, 10, 15];

yol('GET', '/api/push/anahtar', ({ req }) => { ogretmenAl(req); return { acik: ayarAl('vapid_acik') }; });

yol('POST', '/api/push/abone', ({ req, b }) => {
  const { o } = ogretmenAl(req);
  const endpoint = metin(b.endpoint, 1000), p256dh = metin(b.keys?.p256dh, 200), auth = metin(b.keys?.auth, 100);
  if (!/^https:\/\//.test(endpoint) || !p256dh || !auth) hata(400, 'Bildirim aboneliği geçersiz.');
  const dk = HATIRLATMA_DK.includes(Number(b.dk)) ? Number(b.dk) : 5;
  db.prepare(`INSERT INTO push_abone(oturum_id, endpoint, p256dh, auth, dk, olusturma) VALUES(?,?,?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET oturum_id = excluded.oturum_id, p256dh = excluded.p256dh, auth = excluded.auth, dk = excluded.dk`)
    .run(o.id, endpoint, p256dh, auth, dk, simdi());
  if (origin(req).startsWith('https://')) ayarYaz('sunucu_adresi', origin(req));
  return { ok: true, dk };
});

yol('POST', '/api/push/sil', ({ req, b }) => {
  const { o } = ogretmenAl(req);
  db.prepare('DELETE FROM push_abone WHERE oturum_id = ?' + (b.endpoint ? ' AND endpoint = ?' : '')).run(...[o.id, b.endpoint].filter(Boolean));
  return { ok: true };
});

async function pushGonder(abone, veri, ttl) {
  const r = await push.gonder(abone, veri, vapidBilgi(), ttl);
  if (r === 'gecersiz') { db.prepare('DELETE FROM push_abone WHERE id = ?').run(abone.id); flush().catch(() => {}); }
  return r;
}

yol('POST', '/api/push/dene', async ({ req }) => {
  const { o } = ogretmenAl(req);
  sinirla('pushdene:' + o.id, 5);
  const aboneler = db.prepare('SELECT * FROM push_abone WHERE oturum_id = ?').all(o.id);
  if (!aboneler.length) hata(400, 'Bu cihazda bildirim açık değil.');
  const sonuc = await Promise.all(aboneler.map(a => pushGonder(a, { baslik: 'Tahta Anahtarı', metin: 'Bildirimler çalışıyor. Derslerinizden önce burada hatırlatma göreceksiniz.', etiket: 'deneme', url: '/' }, 120)));
  return { ok: sonuc.includes('ok'), mesaj: sonuc.includes('ok') ? null : 'Bildirim gönderilemedi. Bildirimi kapatıp yeniden açın.' };
});

const hatirlatilan = new Set();
let hatirlatmaGunu = '';
/** Her 30 sn: aboneliği olan öğretmenlerin bugünkü derslerine bakar, zamanı gelen hatırlatmayı gönderir. */
async function hatirlatmaTur() {
  const z = trZaman();
  if (hatirlatmaGunu !== z.tarih) { hatirlatilan.clear(); hatirlatmaGunu = z.tarih; }
  const aboneler = db.prepare(`SELECT p.*, o.sahip_id FROM push_abone p JOIN oturumlar o ON o.id = p.oturum_id WHERE o.tur = 'ogretmen'`).all();
  if (!aboneler.length) return;
  const zil = zilListesi(), zm = new Map(zil.map(r => [r.ders_no, r]));
  const tahtalar = db.prepare('SELECT * FROM tahtalar').all(), sinifTahta = new Map(tahtalar.map(t => [t.sinif, t.id]));
  const dak = s => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
  const isler = [], dersOnbellek = new Map();
  for (const a of aboneler) {
    if (!dersOnbellek.has(a.sahip_id)) {
      const ogr = db.prepare('SELECT * FROM ogretmenler WHERE id = ?').get(a.sahip_id);
      dersOnbellek.set(a.sahip_id, ogr && ogr.tur !== 'ortak' ? bugunDersleri(ogr, zm, sinifTahta).filter(d => !d.devredildi && d.bas) : []);
    }
    for (const d of dersOnbellek.get(a.sahip_id)) {
      const kalan = dak(d.bas) - z.dk;
      // 2 dk'lık pencere: zamanlayıcı bir turu kaçırsa da hatırlatma gider
      if (kalan > a.dk || kalan < a.dk - 2 || kalan < 0) continue;
      const anahtar = `${a.id}:${d.ders_no}`;
      if (hatirlatilan.has(anahtar)) continue;
      hatirlatilan.add(anahtar);
      const t = d.tahta_id && tahtalar.find(x => x.id === d.tahta_id);
      const durum = t ? tahtaBilgi(t).durum : null;
      const ek = d.yerine ? ` · ${d.yerine} yerine` : '';
      isler.push(pushGonder(a, {
        baslik: `${d.ders_no}. ders ${kalan > 0 ? kalan + ' dk sonra' : 'başlıyor'} · ${d.sinif}`,
        metin: `${d.ders} · ${d.bas}–${d.bit}${ek}${durum === 'kilitli' ? ' · Tahtayı açmak için dokunun' : durum === 'cevrimdisi' ? ' · Tahta çevrimdışı' : ''}`,
        etiket: `ders-${z.tarih}-${d.ders_no}`, url: '/'
      }, 15 * 60));
    }
  }
  await Promise.all(isler);
}

// ---- tahtayı açan öğretmenin araçları için izin ----
function tahtaIzni(id, ogr) {
  const t = db.prepare('SELECT * FROM tahtalar WHERE id = ?').get(Number(id));
  if (!t) hata(404, 'Tahta bulunamadı.');
  const c = cAl(t.id);
  if (!cevrimici(c)) hata(409, 'Tahta çevrimdışı.');
  if (c.durum !== 'acik') hata(409, 'Önce tahtayı açın.');
  // acanId boşsa tahtayı yönetici açmıştır: o durumda da öğretmen kendisi açmış sayılmaz
  if (c.acanId !== ogr.id && !ogr.bilisim) hata(403, 'Bu tahtayı siz açmadınız. Tahta araçları yalnızca tahtayı açan öğretmende çalışır.');
  return { t, c };
}

// ---- sunum gönderme (dosya bellekte en çok 3 saat) ----
const SUNUM_UZANTI = ['pdf', 'pptx', 'ppt', 'ppsx', 'pps', 'odp', 'docx', 'doc', 'odt', 'xlsx', 'xls', 'ods', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'webm', 'mp3'];
const sunumlar = [];
let sunumNo = 0;
function sunumTemizle() {
  const sinir = simdi() - 3 * 3600e3;
  for (let i = sunumlar.length - 1; i >= 0; i--) if (sunumlar[i].zaman < sinir) sunumlar.splice(i, 1);
  let toplam = sunumlar.reduce((a, s) => a + s.veri.length, 0);
  while (toplam > 120e6 && sunumlar.length) toplam -= sunumlar.shift().veri.length;
}

yol('POST', '/api/sunum/:id', async ({ req, params, query, b }) => {
  const { o, ogr } = ogretmenAl(req);
  const { t } = tahtaIzni(params.id, ogr);
  const ad = metin(query.ad, 120).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_') || 'sunum';
  const uzanti = (ad.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  if (!SUNUM_UZANTI.includes(uzanti)) hata(400, 'Bu dosya türü gönderilemez. PDF, PowerPoint, Word, Excel, resim ya da video seçin.');
  if (!Buffer.isBuffer(b) || b.length < 10) hata(400, 'Dosya boş.');
  for (let i = sunumlar.length - 1; i >= 0; i--) if (sunumlar[i].tahta_id === t.id) sunumlar.splice(i, 1); // tahta başına bir dosya
  const s = { id: ++sunumNo, tahta_id: t.id, ogretmen_id: ogr.id, ad, veri: b, zaman: simdi() };
  sunumlar.push(s); sunumTemizle();
  const r = await komutIlet(t, 'sunum', ogr, 'uygulama', kisiAdi(o, ogr), { url: `/api/tahta/sunum/${s.id}`, ad, boyut: b.length, etiket: ad });
  return { ok: r.ok, mesaj: r.mesaj };
}, { ham: 40_000_000, kimlik: ogretmenAl });

yol('GET', '/api/tahta/sunum/:id', ({ req, params }) => {
  const t = tahtaAl(req);
  const s = sunumlar.find(x => x.id === Number(params.id) && x.tahta_id === t.id);
  if (!s) hata(404, 'Dosyanın süresi dolmuş.');
  return { $ham: s.veri, $tur: 'application/octet-stream' };
});

// ---- faydalı kısayollar: panelden eklenen adresler ----
function kisayolListesi() {
  return db.prepare('SELECT id, ad, url FROM kisayollar').all().sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
}

yol('POST', '/api/yonetim/kisayol', ({ req, b }) => {
  yonetici(req);
  const ad = metin(b.ad, 40), ham = metin(b.url, 2001);
  if (!ad) hata(400, 'Kısayol adı boş olamaz.');
  const u = baglantiDenetle(/^[a-z][a-z0-9+.-]*:\/\//i.test(ham) ? ham : 'https://' + ham); // "eba.gov.tr" yazılabilsin
  if (u.host === req.headers.host) hata(400, 'Tahta Anahtarı\'nın kendi adresi kısayol olamaz.');
  if (db.prepare('SELECT 1 FROM kisayollar WHERE url = ?').get(u.href)) hata(409, 'Bu adres zaten ekli.');
  db.prepare('INSERT INTO kisayollar(ad, url, olusturma) VALUES(?,?,?)').run(ad, u.href, simdi());
  return { ok: true };
});

yol('DELETE', '/api/yonetim/kisayol/:id', ({ req, params }) => {
  yonetici(req);
  db.prepare('DELETE FROM kisayollar WHERE id = ?').run(Number(params.id));
  return { ok: true };
});

// ---- telefonda okutulan karekodun ya da seçilen kısayolun bağlantısını tahtada açma ----
yol('POST', '/api/baglanti/:id', async ({ req, params, b }) => {
  const { o, ogr } = ogretmenAl(req);
  const { t } = tahtaIzni(params.id, ogr);
  sinirla('baglanti:' + ogr.id, 30, 60_000);
  const kisayol = b.kisayol_id ? db.prepare('SELECT * FROM kisayollar WHERE id = ?').get(Number(b.kisayol_id)) : null;
  if (b.kisayol_id && !kisayol) hata(404, 'Bu kısayol kaldırılmış.');
  const u = baglantiDenetle(kisayol ? kisayol.url : b.url);
  // davet ve kilit karekodları sınıfın önünde açılmasın
  if (u.host === req.headers.host) hata(400, 'Bu karekod Tahta Anahtarı\'na ait, tahtada açılamaz.');
  const r = await komutIlet(t, 'goster', ogr, 'uygulama', kisiAdi(o, ogr), { url: u.href, dk: 0, tam_ekran: false, etiket: kisayol ? 'kısayol: ' + kisayol.ad : 'karekod: ' + (u.host + u.pathname).slice(0, 120) });
  if (r.ok) { // sınıf araçları ekranı açıksa ajan onu kapattı
    const s = sahneAl(t.id);
    if (s.token) sahneAnahtar.delete(s.token);
    s.token = null; s.sonGorulme = 0;
    sahneDegisti(s);
  }
  return { ok: r.ok, mesaj: r.mesaj };
});

// ---- kumanda: tuşlar, ses, dokunma ----
const KUMANDA_TUS = ['sonraki', 'onceki', 'bas', 'son', 'siyah', 'ses_art', 'ses_azalt', 'sessiz'];
yol('POST', '/api/kumanda/:id', async ({ req, params, b }) => {
  const { o, ogr } = ogretmenAl(req);
  const { t } = tahtaIzni(params.id, ogr);
  sinirla('kumanda:' + ogr.id, 240, 60_000);
  if (b.tus === 'kapat') return komutIlet(t, 'gosterim_kapat', ogr, 'kumanda', kisiAdi(o, ogr));
  let ek;
  if (b.tikla) {
    const x = Number(b.tikla.x), y = Number(b.tikla.y);
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) hata(400, 'Geçersiz dokunma.');
    ek = { tikla: { x, y } };
  } else if (KUMANDA_TUS.includes(b.tus)) ek = { tus: b.tus };
  else hata(400, 'Geçersiz tuş.');
  const r = await komutIlet(t, 'kumanda', ogr, 'kumanda', kisiAdi(o, ogr), ek);
  return { ok: r.ok, mesaj: r.mesaj };
});

// ---- canlı önizleme: telefon izlerken tahta saniyede bir ekran görüntüsü yollar ----
const onizlemeler = new Map();
const onizlemeAl = id => { let p = onizlemeler.get(id); if (!p) onizlemeler.set(id, p = { kare: null, tur: '', seq: 0, bitis: 0, dinle: new Set() }); return p; };

yol('GET', '/api/onizleme/:id', async ({ req, query, params }) => {
  const { ogr } = ogretmenAl(req);
  const { t } = tahtaIzni(params.id, ogr);
  const p = onizlemeAl(t.id);
  if (p.bitis < simdi()) p.kare = null; // önceki izlemeden kalan eski görüntü gösterilmesin
  if (p.bitis < simdi() + 15_000) { // tahtaya "izleniyor" de; telefon izlemeyi bırakınca 40 sn içinde durur
    p.bitis = simdi() + 40_000;
    komutGonder(t.id, { id: rastgele(8), komut: 'onizleme', sn: 40, yenile: !p.kare });
  }
  await bekleYa(p.dinle, () => p.kare && String(p.seq) !== String(query.seq), 8_000);
  if (!p.kare || String(p.seq) === String(query.seq)) return { yok: true };
  return { $ham: p.kare, $tur: p.tur, $baslik: { 'X-Seq': String(p.seq) } };
});

yol('POST', '/api/tahta/onizleme', ({ req, b }) => {
  const t = tahtaAl(req);
  const tur = b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : null;
  if (!tur) hata(400, 'Desteklenmeyen görüntü.');
  const p = onizlemeAl(t.id);
  p.kare = b; p.tur = tur; p.seq++;
  uyandir(p.dinle);
  return { ok: true, devam: p.bitis > simdi() };
}, { ham: 6_000_000, kimlik: tahtaAl });

// ---------- dosyalar ----------
const TURLER = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
  '.pyz': 'application/octet-stream', '.ico': 'image/x-icon', '.sh': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8'
};
const GUVENLIK = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY' };

function dosyaGonder(res, dosya, donustur) {
  fs.readFile(dosya, (e, icerik) => {
    if (e) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Bulunamadı'); }
    res.writeHead(200, { 'Content-Type': TURLER[path.extname(dosya)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...GUVENLIK });
    res.end(donustur ? donustur(icerik.toString('utf8')) : icerik);
  });
}

function statik(req, res, yolAdi) {
  if (yolAdi === '/' || yolAdi === '/k') return dosyaGonder(res, path.join(PUBLIC, 'index.html'));
  if (yolAdi === '/yonetim') return dosyaGonder(res, path.join(PUBLIC, 'yonetim.html'));
  if (yolAdi === '/sahne') return dosyaGonder(res, path.join(PUBLIC, 'sahne.html'));
  if (yolAdi === '/kur.sh') return dosyaGonder(res, path.join(AJAN, 'kur.sh'), s => s.replaceAll('__SUNUCU__', origin(req)));
  if (yolAdi === '/ajan/tahta-anahtari.pyz') return dosyaGonder(res, path.join(AJAN, 'dist', 'tahta-anahtari.pyz'));
  let ad;
  try { ad = decodeURIComponent(yolAdi); } catch { ad = '\0'; }
  if (ad.includes('\0')) { res.writeHead(400); return res.end(); }
  const dosya = path.normalize(path.join(PUBLIC, ad));
  if (!dosya.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  dosyaGonder(res, dosya);
}

function hamOku(req, sinir) {
  return new Promise((coz, red) => {
    let boyut = 0; const parcalar = [];
    req.on('data', p => { boyut += p.length; if (boyut > sinir) { red(new HttpHata(413, 'Gönderilen veri çok büyük.')); req.destroy(); } else parcalar.push(p); });
    req.on('end', () => coz(Buffer.concat(parcalar)));
    req.on('error', red);
  });
}

function govdeOku(req, sinir = 1_000_000) {
  return new Promise((coz, red) => {
    let boyut = 0; const parcalar = [];
    req.on('data', p => { boyut += p.length; if (boyut > sinir) { red(new HttpHata(413, 'Gönderilen veri çok büyük.')); req.destroy(); } else parcalar.push(p); });
    req.on('end', () => {
      if (!parcalar.length) return coz({});
      try { coz(JSON.parse(Buffer.concat(parcalar).toString('utf8'))); } catch { red(new HttpHata(400, 'Geçersiz veri.')); }
    });
    req.on('error', red);
  });
}

const sunucu = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); } // ör. "//"
  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return statik(req, res, url.pathname);
  }
  const cevap = (kod, nesne, ek = {}) => {
    if (res.writableEnded || res.destroyed) return;
    res.writeHead(kod, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...GUVENLIK, ...ek });
    res.end(JSON.stringify(nesne));
  };
  try {
    let eslesen, params;
    for (const y of yollar) {
      const m = url.pathname.match(y.desen);
      if (m) { if (y.yontem === req.method) { eslesen = y; params = m.groups || {}; break; } eslesen ??= null; }
    }
    if (!eslesen) hata(eslesen === null ? 405 : 404, 'Bulunamadı.');
    // Tarayıcıdan gelen yazma isteklerinde başka siteden gönderimi engelle
    if (req.method !== 'GET' && req.headers.origin && req.headers.origin !== origin(req)) hata(403, 'İzin verilmeyen kaynak.');
    eslesen.kimlik?.(req); // büyük dosyalar oturum doğrulanmadan belleğe alınmaz
    const b = req.method === 'GET' ? {} : eslesen.ham ? await hamOku(req, eslesen.ham) : await govdeOku(req);
    const sonuc = await eslesen.isleyici({ req, res, b, params, query: Object.fromEntries(url.searchParams) });
    if (req.method !== 'GET') {
      try { await flush(); }
      catch (e) { console.error('Turso kayıt hatası:', e.message); hata(503, 'Şu anda kaydedilemedi, birazdan tekrar deneyin.'); }
    }
    if (sonuc?.$ham) {
      if (res.writableEnded || res.destroyed) return;
      res.writeHead(200, { 'Content-Type': sonuc.$tur, 'Cache-Control': 'no-store', ...GUVENLIK, ...sonuc.$baslik });
      return res.end(sonuc.$ham);
    }
    const { $cerez, ...govde } = sonuc || {};
    cevap(200, govde, $cerez ? { 'Set-Cookie': $cerez } : {});
  } catch (e) {
    if (!(e instanceof HttpHata)) console.error(e);
    cevap(e.kod || 500, { hata: e instanceof HttpHata ? e.message : 'Sunucu hatası.' });
  }
});

await hazir;
if (!ayarAl('acil_gizli')) ayarYaz('acil_gizli', crypto.randomBytes(20).toString('hex'));
// Eski sürüm asıl anahtarları tahtalara gönderiyordu: hepsi bir kez yenilenir, telefon ve tahtalar yenisini kendiliğinden alır.
if (ayarAl('gizli_surumu') !== '2') islem(() => {
  for (const o of db.prepare('SELECT id FROM ogretmenler').all()) db.prepare('UPDATE ogretmenler SET gizli = ? WHERE id = ?').run(yeniGizli(), o.id);
  ayarYaz('acil_gizli', yeniGizli());
  ayarYaz('veri_surumu', simdi());
  ayarYaz('gizli_surumu', '2');
});
if (!ayarAl('veri_surumu')) ayarYaz('veri_surumu', simdi());
yoneticiSifresi();
if (!ayarAl('vapid_ozel')) { const v = push.vapidUret(); ayarYaz('vapid_ozel', v.ozel); ayarYaz('vapid_acik', v.acik); }
setInterval(() => hatirlatmaTur().catch(e => console.error('Hatırlatma:', e.message)), 30_000).unref();
// Eski kayıtları temizle: 180 günden eski günlük, 90 gündür kullanılmayan oturum
setInterval(() => {
  db.prepare('DELETE FROM gunluk WHERE zaman < ?').run(simdi() - 180 * 86400e3);
  db.prepare('DELETE FROM oturumlar WHERE son_kullanim < ?').run(simdi() - 90 * 86400e3);
  db.prepare('DELETE FROM push_abone WHERE oturum_id NOT IN (SELECT id FROM oturumlar)').run();
  for (const [k, v] of denemeler) if (v.at(-1) < simdi() - 3600e3) denemeler.delete(k);
  flush().catch(() => {});
}, 6 * 3600e3).unref();
await flush();

process.on('SIGTERM', () => flush().catch(e => console.error(e.message)).finally(() => process.exit(0)));
sunucu.listen(PORT, () => {
  console.log(`Tahta Anahtarı çalışıyor → http://localhost:${PORT}  (yönetim: /yonetim)`);
  if (!process.env.YONETICI_SIFRESI) console.log(`Yönetici şifresi: data/yonetici_sifresi.txt`);
});
