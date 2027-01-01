// İnternetsiz kod ve Face ID / parmak izi (WebAuthn) doğrulaması. Bağımlılık yok, yalnızca node:crypto.
import crypto from 'node:crypto';

const sha256 = b => crypto.createHash('sha256').update(b).digest();

/**
 * İnternetsiz açma kodu. Tahta ekranda rastgele bir sayı (nonce) gösterir; telefon ve tahta
 * aynı gizli anahtarla aynı 6 haneli kodu hesaplar. Aynı formül ajan (Python) ve uygulamada (JS) var.
 */
export function kodHesapla(gizliHex, tahtaId, nonce) {
  const h = crypto.createHmac('sha256', Buffer.from(gizliHex, 'hex')).update(`${tahtaId}:${nonce}`).digest();
  const o = h[31] & 15;
  const n = (((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000;
  return String(n).padStart(6, '0');
}

/**
 * Tahtaya özel anahtar. Tahtalara öğretmenin asıl anahtarı değil bu gönderilir: bir tahtadan
 * okunan anahtarlar başka tahtada kod üretemez. Aynı türetme uygulamada (app.js) da var.
 */
export function tahtaGizli(gizliHex, tahtaId) {
  return crypto.createHmac('sha256', Buffer.from(gizliHex, 'hex')).update(`tahta:${tahtaId}`).digest('hex');
}

// ---- WebAuthn ----
const meydanlar = new Map(); // anahtar -> { c, son, tur }

export function meydanUret(anahtar, tur) {
  const c = crypto.randomBytes(32).toString('base64url');
  meydanlar.set(anahtar, { c, son: Date.now() + 120_000, tur });
  if (meydanlar.size > 5000) for (const [k, v] of meydanlar) if (v.son < Date.now()) meydanlar.delete(k);
  return c;
}

function meydanAl(anahtar, tur) {
  const m = meydanlar.get(anahtar);
  meydanlar.delete(anahtar);
  if (!m || m.son < Date.now() || m.tur !== tur) throw new Error('Doğrulamanın süresi doldu, tekrar deneyin.');
  return m.c;
}

function istemciVerisi(b64, tur, meydan, origin) {
  const cd = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
  if (cd.type !== tur) throw new Error('Doğrulama türü hatalı.');
  if (cd.challenge !== meydan) throw new Error('Doğrulama eşleşmedi.');
  if (cd.origin !== origin) throw new Error('Doğrulama başka bir adresten geldi.');
}

function authDataKontrol(ad, rpId) {
  if (ad.length < 37) throw new Error('Doğrulama verisi eksik.');
  if (!sha256(rpId).equals(ad.subarray(0, 32))) throw new Error('Doğrulama bu siteye ait değil.');
  if (!(ad[32] & 0x01)) throw new Error('Kullanıcı onayı yok.');
  if (!(ad[32] & 0x04)) throw new Error('Face ID / parmak izi doğrulaması yapılmadı.');
}

const anahtarYap = spkiB64 => crypto.createPublicKey({ key: Buffer.from(spkiB64, 'base64url'), format: 'der', type: 'spki' });

/** Kayıt: tarayıcı getPublicKey() ile SPKI anahtarını verir, CBOR çözmeye gerek kalmaz. */
export function kayitDogrula({ anahtar, origin, rpId, yanit }) {
  const meydan = meydanAl(anahtar, 'kayit');
  istemciVerisi(yanit.clientDataJSON, 'webauthn.create', meydan, origin);
  const ad = Buffer.from(yanit.authenticatorData || '', 'base64url');
  authDataKontrol(ad, rpId);
  if (![-7, -8, -257].includes(yanit.alg)) throw new Error('Bu cihazın anahtar türü desteklenmiyor.');
  anahtarYap(yanit.publicKey); // geçerli bir anahtar mı
  if (typeof yanit.id !== 'string' || !yanit.id || yanit.id.length > 1400) throw new Error('Anahtar kimliği hatalı.');
  return { credId: yanit.id, pubkey: yanit.publicKey, alg: yanit.alg, sayac: ad.readUInt32BE(33) };
}

/** Giriş: imzayı kayıtlı anahtarla doğrular, yeni sayaç değerini döndürür. */
export function girisDogrula({ anahtar, origin, rpId, yanit, kayit }) {
  const meydan = meydanAl(anahtar, 'giris');
  istemciVerisi(yanit.clientDataJSON, 'webauthn.get', meydan, origin);
  const ad = Buffer.from(yanit.authenticatorData, 'base64url');
  authDataKontrol(ad, rpId);
  const veri = Buffer.concat([ad, sha256(Buffer.from(yanit.clientDataJSON, 'base64url'))]);
  const key = anahtarYap(kayit.pubkey);
  const imza = Buffer.from(yanit.signature, 'base64url');
  const ok = kayit.alg === -8 ? crypto.verify(null, veri, key, imza)
    : crypto.verify('sha256', veri, kayit.alg === -7 ? { key, dsaEncoding: 'der' } : key, imza);
  if (!ok) throw new Error('Face ID / parmak izi doğrulanamadı.');
  const sayac = ad.readUInt32BE(33);
  if (kayit.sayac && sayac && sayac <= kayit.sayac) throw new Error('Anahtar kopyalanmış olabilir; yöneticinize bildirin.');
  return sayac;
}
