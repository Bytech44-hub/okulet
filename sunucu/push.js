// Web Push (bağımlılıksız): VAPID imzası (RFC 8292) ve aes128gcm şifreleme (RFC 8291).
import crypto from 'node:crypto';

const b64u = b => Buffer.from(b).toString('base64url');
const ub64 = s => Buffer.from(String(s), 'base64url');

/** Yeni VAPID anahtar çifti: { ozel: JWK (JSON), acik: base64url ham nokta } */
export function vapidUret() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const j = publicKey.export({ format: 'jwk' });
  return { ozel: JSON.stringify(privateKey.export({ format: 'jwk' })), acik: b64u(Buffer.concat([Buffer.from([4]), ub64(j.x), ub64(j.y)])) };
}

function jwt(aud, konu, ozelJwk) {
  const bas = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const yuk = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: konu }));
  const anahtar = crypto.createPrivateKey({ key: JSON.parse(ozelJwk), format: 'jwk' });
  const imza = crypto.sign('sha256', Buffer.from(`${bas}.${yuk}`), { key: anahtar, dsaEncoding: 'ieee-p1363' });
  return `${bas}.${yuk}.${b64u(imza)}`;
}

/** Yükü aboneliğin anahtarlarıyla şifreler (tek kayıt, aes128gcm). */
export function sifrele(metin, p256dh, auth) {
  const uaAcik = ub64(p256dh), gizli = ub64(auth);
  const ecdh = crypto.createECDH('prime256v1');
  const asAcik = ecdh.generateKeys();
  const ortak = ecdh.computeSecret(uaAcik);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ortak, gizli, Buffer.concat([Buffer.from('WebPush: info\0'), uaAcik, asAcik]), 32));
  const tuz = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, tuz, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, tuz, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const sifreli = Buffer.concat([c.update(Buffer.concat([Buffer.from(metin), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([tuz, rs, Buffer.from([asAcik.length]), asAcik, sifreli]);
}

/**
 * Bildirimi gönderir. Dönen değer: 'ok' | 'gecersiz' (abonelik silinmeli) | 'hata'.
 * abone: { endpoint, p256dh, auth }, vapid: { ozel, acik, konu }
 */
export async function gonder(abone, veri, vapid, ttl = 600) {
  let u;
  try { u = new URL(abone.endpoint); } catch { return 'gecersiz'; }
  if (u.protocol !== 'https:') return 'gecersiz';
  try {
    const r = await fetch(abone.endpoint, {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `vapid t=${jwt(u.origin, vapid.konu, vapid.ozel)}, k=${vapid.acik}`,
        'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: 'high'
      },
      body: sifrele(JSON.stringify(veri), abone.p256dh, abone.auth)
    });
    if (r.status === 404 || r.status === 410) return 'gecersiz';
    if (!r.ok) { console.error('Push hatası', r.status, (await r.text()).slice(0, 200)); return 'hata'; }
    return 'ok';
  } catch (e) { console.error('Push gönderilemedi:', e.message); return 'hata'; }
}
