// Tahta Anahtarı – öğretmen uygulaması
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const kacis = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const GUNLER = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DURUM_ADI = { acik: 'Açık', kilitli: 'Kilitli', cevrimdisi: 'Çevrimdışı' };

const IKON = {
  ev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>',
  tahta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  kod: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2"/><rect x="8" y="8" width="8" height="8" rx="1"/></svg>',
  takvim: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>',
  ayar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  kilitAcik: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.8-1.2"/></svg>',
  kilit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  parmak: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 11v3a8 8 0 0 1-2 5.3M8.5 8.5A4 4 0 0 1 16 11v1.5M16 16c-.2 1.6-.7 3-1.5 4.3M5 15a13 13 0 0 0 .4-4A6.6 6.6 0 0 1 18 8.4M19 12v.5c0 1.2-.1 2.4-.3 3.5"/></svg>'
};

// ---------- durum ----------
const S = {
  token: localStorage.getItem('ta_token'),
  ben: JSON.parse(localStorage.getItem('ta_ben') || 'null'),
  sekme: 'ana',
  saatFarki: 0,
  programGun: null,
  arama: '',
  mesgul: new Set(),
  kod: null // { tahtaId, nonce, sonuc }
};

function bildir(mesaj, hataMi = false) {
  const kutu = $('#bildirim');
  kutu.innerHTML = `<div class="${hataMi ? 'hata' : ''}">${kacis(mesaj)}</div>`;
  clearTimeout(bildir.t);
  bildir.t = setTimeout(() => (kutu.innerHTML = ''), hataMi ? 5000 : 3000);
}

async function api(yol, govde) {
  const ham = govde instanceof Blob;
  const r = await fetch(yol, {
    method: govde === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': ham ? govde.type : 'application/json', ...(S.token && { Authorization: 'Bearer ' + S.token }) },
    body: govde === undefined ? undefined : ham ? govde : JSON.stringify(govde)
  });
  const veri = await r.json().catch(() => ({}));
  if (r.status === 401 && S.token) { cikisYap(veri.hata); throw new Error(veri.hata || 'Oturum kapandı.'); }
  if (!r.ok) { const e = new Error(veri.hata || 'Sunucuya ulaşılamadı.'); e.kod = r.status; throw e; }
  return veri;
}

function cikisYap(mesaj) {
  localStorage.removeItem('ta_token'); localStorage.removeItem('ta_ben');
  S.token = null; S.ben = null;
  ciz();
  if (mesaj) bildir(mesaj, true);
}

// ---------- zaman (Türkiye saati, sunucuya göre) ----------
function trSimdi() {
  const d = new Date(Date.now() + S.saatFarki + 3 * 3600e3);
  return { gun: d.getUTCDay() || 7, dk: d.getUTCHours() * 60 + d.getUTCMinutes(), d };
}
const dakika = s => { const [h, m] = String(s || '0:0').split(':').map(Number); return h * 60 + m; };
const saatYaz = ms => { const d = new Date(ms + 3 * 3600e3); return d.toISOString().slice(11, 16); };

// ---------- base64url ----------
const b2buf = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const buf2b = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// ---------- veriyi yenile ----------
async function yenile(sessiz = true) {
  if (!S.token) return;
  try {
    const ben = await api('/api/ben');
    S.saatFarki = ben.zaman.ms - Date.now();
    S.ben = ben;
    localStorage.setItem('ta_ben', JSON.stringify(ben));
    ciz();
  } catch (e) {
    if (!sessiz) bildir(e.message, true);
  }
}

// ---------- Face ID / parmak izi ----------
const biyometrikVar = () => !!(window.PublicKeyCredential && navigator.credentials);

async function biyometrikDogrula() {
  const o = await api('/api/meydan', {});
  const cred = await navigator.credentials.get({ publicKey: {
    challenge: b2buf(o.challenge), rpId: o.rpId, userVerification: 'required', timeout: o.timeout,
    allowCredentials: o.allowCredentials.map(c => ({ type: 'public-key', id: b2buf(c.id) }))
  } });
  const r = cred.response;
  return { id: cred.id, clientDataJSON: buf2b(r.clientDataJSON), authenticatorData: buf2b(r.authenticatorData), signature: buf2b(r.signature) };
}

async function anahtarEkle() {
  if (!biyometrikVar()) return bildir('Bu tarayıcı Face ID / parmak izini desteklemiyor.', true);
  try {
    const o = await api('/api/anahtar/baslat', {});
    const cred = await navigator.credentials.create({ publicKey: {
      ...o, challenge: b2buf(o.challenge), user: { ...o.user, id: b2buf(o.user.id) },
      excludeCredentials: o.excludeCredentials.map(c => ({ ...c, id: b2buf(c.id) }))
    } });
    const r = cred.response;
    if (!r.getPublicKey || !r.getPublicKey()) throw new Error('Bu tarayıcı sürümü desteklemiyor. Tarayıcınızı güncelleyin.');
    await api('/api/anahtar/kaydet', {
      id: cred.id, clientDataJSON: buf2b(r.clientDataJSON), authenticatorData: buf2b(r.getAuthenticatorData()),
      publicKey: buf2b(r.getPublicKey()), alg: r.getPublicKeyAlgorithm()
    });
    bildir('Face ID / parmak izi eklendi. Tahtayı açarken sorulacak.');
    yenile();
  } catch (e) {
    if (e.name === 'NotAllowedError') return bildir('İşlem iptal edildi.', true);
    if (e.name === 'InvalidStateError') return bildir('Bu cihaz zaten kayıtlı.', true);
    bildir(e.message, true);
  }
}

// ---------- komutlar ----------
async function komut(tahtaId, ne) {
  const anahtar = `${tahtaId}:${ne}`;
  if (S.mesgul.has(anahtar)) return;
  S.mesgul.add(anahtar); ciz();
  try {
    let dogrulama;
    if (ne === 'ac' && S.ben.anahtar_sayisi > 0) dogrulama = await biyometrikDogrula();
    let r;
    try { r = await api('/api/komut', { tahta_id: tahtaId, komut: ne, dogrulama }); }
    catch (e) {
      if (e.message !== 'BIYOMETRIK_GEREKLI') throw e;
      r = await api('/api/komut', { tahta_id: tahtaId, komut: ne, dogrulama: await biyometrikDogrula() });
    }
    const t = S.ben.tahtalar.find(x => x.id === tahtaId);
    if (t) Object.assign(t, r.tahta);
    if (r.ok) bildir(`${r.tahta.ad} ${ne === 'ac' ? 'açıldı' : ne === 'kilitle' ? 'kilitlendi' : 'süresi 15 dk uzatıldı'}.`);
    else bildir(r.mesaj, true);
  } catch (e) {
    bildir(e.name === 'NotAllowedError' ? 'Doğrulama iptal edildi.' : e.message, true);
  } finally {
    S.mesgul.delete(anahtar); ciz();
  }
}

// ---------- internetsiz kod ----------
async function hmac(anahtar, yazi) {
  const key = await crypto.subtle.importKey('raw', anahtar, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(yazi)));
}

async function kodHesapla(gizliHex, tahtaId, nonce) {
  const asil = new Uint8Array(gizliHex.match(/../g).map(h => parseInt(h, 16)));
  // tahtalar yalnızca kendilerine özel türetilmiş anahtarı bilir (guvenlik.js: tahtaGizli)
  const h = await hmac(await hmac(asil, `tahta:${tahtaId}`), `${tahtaId}:${nonce}`);
  const o = h[31] & 15;
  const n = (((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000;
  return String(n).padStart(6, '0');
}

async function kodGoster(tahtaId, nonce) {
  if (!S.ben?.gizli) return bildir('Önce uygulamayı internete bağlıyken bir kez açın.', true);
  S.kod = { tahtaId, nonce, sonuc: await kodHesapla(S.ben.gizli, tahtaId, nonce) };
  S.sekme = 'kod';
  ciz();
}

function karekodCoz(metin) {
  try {
    const u = new URL(metin);
    const p = new URLSearchParams(u.hash.slice(1));
    const t = Number(p.get('t')), n = p.get('n');
    if (t && /^\d{6}$/.test(n || '')) return { t, n };
  } catch { /* karekod bizim değil */ }
  return null;
}

let kameraAkisi = null;
function kameraKapat() { kameraAkisi?.getTracks().forEach(t => t.stop()); kameraAkisi = null; }

async function jsQRYukle() {
  if (!window.jsQR) await new Promise((ok, red) => { const s = document.createElement('script'); s.src = '/lib/jsQR.js'; s.onload = ok; s.onerror = red; document.head.append(s); });
}

async function kameraAc() {
  try {
    await jsQRYukle();
    kameraAkisi = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch {
    return bildir('Kamera açılamadı. Tahtadaki 6 haneli sayıyı elle girin.', true);
  }
  S.kameraAcik = true; ciz();
  const video = $('#kameraVideo');
  video.srcObject = kameraAkisi;
  await video.play().catch(() => {});
  const tuval = document.createElement('canvas'), cz = tuval.getContext('2d', { willReadFrequently: true });
  const tara = async () => {
    if (!kameraAkisi) return;
    if (video.videoWidth) {
      const w = 480, h = Math.round(480 * video.videoHeight / video.videoWidth);
      tuval.width = w; tuval.height = h; cz.drawImage(video, 0, 0, w, h);
      const sonuc = jsQR(cz.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
      const k = sonuc && karekodCoz(sonuc.data);
      if (k) { kameraKapat(); S.kameraAcik = false; navigator.vibrate?.(60); return kodGoster(k.t, k.n); }
    }
    requestAnimationFrame(tara);
  };
  tara();
}

// ---------- eşleşme ----------
async function eslestir(kod, ad) {
  const dugme = $('#eslestirDugme');
  if (dugme) { dugme.disabled = true; dugme.innerHTML = '<span class="donen"></span>'; }
  try {
    const cihaz = navigator.userAgentData?.platform || (navigator.userAgent.match(/\(([^)]+)\)/)?.[1] ?? '').slice(0, 80);
    const r = await api('/api/eslestir', { davet: kod, cihaz, ad });
    if (r.ad_gerekli) { S.adGerekli = { davet: kod, hesap: r.hesap }; return ciz(); }
    S.adGerekli = null;
    S.token = r.token; localStorage.setItem('ta_token', r.token);
    history.replaceState(null, '', '/');
    await yenile(false);
    bildir('Hoş geldiniz! Cihazınız okulunuza bağlandı.');
  } catch (e) {
    bildir(e.message, true);
    if (dugme) { dugme.disabled = false; dugme.textContent = 'Bağlan'; }
  }
}

// ---------- çizim ----------
function logo(boyut = 40) {
  return `<img class="logo" src="/ikon.svg" width="${boyut}" height="${boyut}" alt="">`;
}

function adEkrani() {
  return `<div class="giris">
    ${logo(72)}
    <h1>Hoş geldiniz</h1>
    <p><b>${kacis(S.adGerekli.hesap)}</b> ortak hesabına bağlanıyorsunuz. Tahtayı kimin açtığı kayıtlarda görünsün diye adınızı ve soyadınızı yazın.</p>
    <form id="adForm">
      <input id="kisiAd" maxlength="60" autocomplete="name" placeholder="Adınız Soyadınız" required style="letter-spacing:0;text-transform:none;font-size:20px">
      <button class="dugme turuncu tam" id="eslestirDugme">Bağlan</button>
    </form>
  </div>`;
}

function girisEkrani() {
  if (S.adGerekli) return adEkrani();
  const davet = new URLSearchParams(location.hash.slice(1)).get('davet') || '';
  return `<div class="giris">
    ${logo(72)}
    <h1>Tahta Anahtarı</h1>
    <p>Sınıfınızdaki akıllı tahtayı telefonunuzdan açın. Başlamak için okulunuzun verdiği davet kodunu girin.</p>
    <form id="eslestirForm">
      <input id="davetKod" maxlength="12" autocomplete="one-time-code" placeholder="DAVET KODU" value="${kacis(davet)}" required>
      <button class="dugme turuncu tam" id="eslestirDugme">Bağlan</button>
    </form>
    <div class="not">Davet karekodunu telefonunuzun kamerasıyla okutursanız kod kendiliğinden gelir.</div>
  </div>`;
}

function selam() {
  const s = trSimdi().d.getUTCHours();
  return s < 11 ? 'Günaydın' : s < 18 ? 'İyi günler' : 'İyi akşamlar';
}

function ustBant() {
  const { d } = trSimdi();
  return `<div class="ust"><div class="satir">${logo()}<div><div class="selam">${selam()}</div><div class="ad">${kacis(adKisa(gorunenAd()))}</div></div>
    <div class="okul">${kacis(S.ben.okul)}<br>${d.getUTCDate()} ${AYLAR[d.getUTCMonth()]} ${GUNLER[d.getUTCDay() || 7]}</div></div></div>`;
}

const ortakMi = () => S.ben?.ogretmen.tur === 'ortak';
const gorunenAd = () => ortakMi() ? S.ben.ogretmen.kisi : S.ben.ogretmen.ad;
const adKisa = ad => String(ad).toLocaleLowerCase('tr-TR').replace(/(^|\s)\S/g, h => h.toLocaleUpperCase('tr-TR'));
const tahtaBul = id => S.ben.tahtalar.find(t => t.id === id);

function durumRozeti(t) {
  if (!t) return '<span class="durum">Tahta tanımlı değil</span>';
  if (!t.kurulu) return '<span class="durum">Kurulmadı</span>';
  const ek = t.durum === 'acik' && t.kilit_zamani ? ` · ${saatYaz(t.kilit_zamani)}'e kadar` : '';
  return `<span class="durum ${t.durum}">${DURUM_ADI[t.durum] || t.durum}${ek}</span>`;
}

function tahtaDugmeleri(t, buyuk = false) {
  if (!t || !t.kurulu) return '';
  const yuk = ne => S.mesgul.has(`${t.id}:${ne}`);
  const k = buyuk ? '' : ' kucuk';
  if (t.durum === 'cevrimdisi') {
    return `<button class="dugme ikincil${k}" data-kod-tahta="${t.id}">${IKON.kod} İnternetsiz kod</button>`;
  }
  if (t.durum === 'acik') {
    return `<button class="dugme ikincil${k}" data-komut="uzat" data-tahta="${t.id}" ${yuk('uzat') ? 'disabled' : ''}>${yuk('uzat') ? '<span class="donen"></span>' : '+15 dk'}</button>
      <button class="dugme${k}" data-komut="kilitle" data-tahta="${t.id}" ${yuk('kilitle') ? 'disabled' : ''}>${yuk('kilitle') ? '<span class="donen"></span>' : IKON.kilit + ' Kilitle'}</button>`;
  }
  const biyo = S.ben.anahtar_sayisi > 0 ? IKON.parmak : IKON.kilitAcik;
  return `<button class="dugme turuncu${k}" data-komut="ac" data-tahta="${t.id}" ${yuk('ac') ? 'disabled' : ''}>${yuk('ac') ? '<span class="donen"></span>' : biyo + ' Tahtayı aç'}</button>`;
}

function bugunDersleri() {
  if (S.ben.bugun) return S.ben.bugun.filter(d => !d.devredildi);
  const { gun } = trSimdi();
  return S.ben.hafta.filter(d => d.gun === gun);
}

function ortakAnaSayfa() {
  const o = S.ben.ogretmen;
  let html = `<div class="kart vurgu"><div class="etiket">ORTAK HESAP</div><div class="buyuk">${kacis(adKisa(o.ad))}</div>
    <div class="alt">${o.saat ? `Tahtaları her gün ${o.saat} arasında açabilirsiniz.` : 'Tahtaları istediğiniz saatte açabilirsiniz.'}</div>
    ${o.saat_uygun ? '' : '<div style="margin-top:10px"><span class="durum cevrimdisi">Şu an izinli saat dışında</span></div>'}</div>`;
  if (S.ben.anahtar_sayisi === 0 && biyometrikVar()) {
    html += `<div class="kart ipucu"><div class="baslik">Face ID / parmak izi ile açın</div>
      <div class="alt">Telefonunuz başkasının elindeyken tahtayı kimse açamasın.</div>
      <div class="dugmeler"><button class="dugme turuncu kucuk" data-eylem="anahtar">${IKON.parmak} Etkinleştir</button></div></div>`;
  }
  return ustBant() + `<div class="icerik" style="padding-bottom:0">${html}</div>` + tahtaListesi('Tahtalar');
}

function anaSayfa() {
  if (ortakMi()) return ortakAnaSayfa();
  const { dk } = trSimdi();
  const dersler = bugunDersleri();
  const simdiki = dersler.find(d => dk >= dakika(d.bas) - 10 && dk < dakika(d.bit));
  const siradaki = !simdiki && dersler.find(d => dakika(d.bas) > dk);
  const odak = simdiki || siradaki;
  let html = '';
  if (odak) {
    const t = tahtaBul(odak.tahta_id);
    const kalan = dakika(odak.bas) - dk;
    const etiket = simdiki ? (kalan > 0 ? `${kalan} DK SONRA BAŞLIYOR` : 'ŞU ANKİ DERS') : `SIRADAKİ DERS · ${kalan >= 60 ? Math.floor(kalan / 60) + ' sa ' : ''}${kalan % 60} dk sonra`;
    html += `<div class="kart vurgu"><div class="etiket">${etiket}</div>
      <div class="buyuk">${kacis(odak.sinif)} · ${kacis(odak.ders)}</div>
      <div class="alt">${odak.ders_no}. ders · ${odak.bas} – ${odak.bit}</div>
      <div style="margin-top:12px">${durumRozeti(t)}</div>
      <div class="dugmeler">${tahtaDugmeleri(t, true)}</div>
      ${t ? `<div class="dugmeler" style="margin-top:8px"><button class="dugme ikincil kucuk" data-sinif="${t.id}">Sunum, kumanda, sınıf araçları, yoklama</button></div>` : ''}</div>`;
  } else {
    html += `<div class="kart vurgu"><div class="etiket">BUGÜN</div><div class="buyuk">${dersler.length ? 'Bugünkü dersleriniz bitti' : 'Bugün dersiniz yok'}</div>
      <div class="alt">Başka bir tahtayı açmak için "Tahtalar" sekmesini kullanın.</div></div>`;
  }
  if (S.ben.anahtar_sayisi === 0 && biyometrikVar()) {
    html += `<div class="kart ipucu"><div class="baslik">Face ID / parmak izi ile açın</div>
      <div class="alt">Telefonunuz başkasının elindeyken tahtanızı kimse açamasın. Bir kez etkinleştirmeniz yeterli.</div>
      <div class="dugmeler"><button class="dugme turuncu kucuk" data-eylem="anahtar">${IKON.parmak} Etkinleştir</button></div></div>`;
  }
  html += degisiklikKarti() + arizaKarti();
  const tumu = S.ben.bugun || dersler;
  if (tumu.length) {
    html += `<h2>Bugünkü derslerim</h2><div class="kart liste">${tumu.map(d => {
      const t = tahtaBul(d.tahta_id), gecti = dk >= dakika(d.bit), su = d === simdiki;
      const not = d.yerine ? `<span class="rozet">${kacis(adKisa(d.yerine))} yerine</span>` : d.devredildi ? `<span class="rozet gri">${kacis(adKisa(d.devredildi))} girecek</span>` : '';
      return `<div class="oge ${su ? 'simdi' : ''} ${gecti || d.devredildi ? 'gecti' : ''}"><div class="saat"><b>${d.bas}</b>${d.bit}</div>
        <div class="orta"><div class="baslik">${kacis(d.sinif)} · ${kacis(d.ders)}${not}</div><div>${durumRozeti(t)}</div></div>
        ${t && !d.devredildi ? `<button class="dugme ikincil kucuk" data-sinif="${t.id}">Menü</button>` : ''}</div>`;
    }).join('')}</div>`;
  }
  return ustBant() + `<div class="icerik">${html}</div>`;
}

function degisiklikKarti() {
  const z = trSimdi().d.toISOString().slice(0, 10);
  const liste = (S.ben.degisiklikler || []);
  if (!liste.length) return '';
  return `<div class="kart ipucu"><div class="baslik">Ders değişikliği</div>${liste.slice(0, 5).map(d =>
    `<div class="alt" style="margin-top:6px">${d.tarih === z ? '<b>Bugün</b>' : kacis(tarihYaz(d.tarih))} · ${kacis(d.sinif)} ${d.ders_no}. ders${d.eski_ad ? ` (${kacis(adKisa(d.eski_ad))} yerine)` : ''}${d.aciklama ? ' · ' + kacis(d.aciklama) : ''}</div>`).join('')}</div>`;
}
const tarihYaz = t => { const d = new Date(t + 'T12:00:00Z'); return `${d.getUTCDate()} ${AYLAR[d.getUTCMonth()]} ${GUNLER[d.getUTCDay() || 7]}`; };

function arizaKarti() {
  if (!S.ben.bilisim) return '';
  const a = S.ben.arizalar || [];
  return `<h2>Arıza bildirimleri (${a.length})</h2>${a.length ? `<div class="kart liste">${a.map(x => `<div class="oge"><div class="orta">
      <div class="baslik">${kacis(x.tahta || 'Genel')} · ${kacis(x.tur)}</div>
      <div class="alt">${kacis(x.aciklama || '')}${x.aciklama ? ' · ' : ''}${kacis(adKisa(x.kisi || x.ogretmen || ''))} · ${saatYaz(x.zaman)}</div></div>
      <button class="dugme ikincil kucuk" data-ariza-coz="${x.id}">Çözüldü</button></div>`).join('')}</div>` : '<div class="kart bos">Açık arıza yok.</div>'}`;
}

function tahtalarSayfasi() { return tahtaListesi('Tüm tahtalar', true); }

function tahtaListesi(baslik, ust = false) {
  const q = S.arama.toLocaleLowerCase('tr-TR');
  const liste = S.ben.tahtalar.filter(t => !q || `${t.ad} ${t.sinif}`.toLocaleLowerCase('tr-TR').includes(q));
  return `<div class="icerik duz" style="${ust ? '' : 'margin-top:0;padding-top:0'}"><h2 style="margin-top:${ust ? 'calc(env(safe-area-inset-top) + 8px)' : '4px'}">${baslik}</h2>
    <input class="arama" id="arama" placeholder="Sınıf ara (örn. 6-A)" value="${kacis(S.arama)}">
    ${liste.length ? `<div class="kart liste">${liste.map(t => `<div class="oge"><div class="orta"><button class="tahta-ad baslik" data-sinif="${t.id}">${kacis(t.ad)} ›</button><div>${durumRozeti(t)}</div></div>
      <div style="display:flex;gap:6px">${tahtaDugmeleri(t)}</div></div>`).join('')}</div>` : '<div class="bos">Tahta bulunamadı.</div>'}
  </div>`;
}

// ---------- sınıf sayfası: araçlar, kamera, ekran, yoklama, arıza ----------
const ARIZA_TURLERI = ['Tahta açılmıyor', 'Dokunmatik çalışmıyor', 'Ses yok', 'Görüntü yok', 'İnternet yok', 'Kalem / silgi', 'Diğer'];
const resimOnbellek = new Map();

async function sinifAc(id) {
  S.sinifId = id; S.sinif = null; S.yoklamaYok = null; S.sekme = 'sinif'; ciz(); scrollTo(0, 0);
  await sinifYenile();
}
async function sinifYenile() {
  try {
    S.sinif = await api('/api/sinif/' + S.sinifId);
    if (S.yoklamaDers == null || S.yoklamaTahta !== S.sinifId) S.yoklamaDers = S.sinif.ders_no ?? S.sinif.zil[0]?.ders_no ?? null;
    if (S.yoklamaYok == null || S.yoklamaTahta !== S.sinifId) S.yoklamaYok = new Set(S.sinif.yoklamalar[S.yoklamaDers]?.yoklar || []);
    S.yoklamaTahta = S.sinifId;
    ciz(); resimleriYukle();
  } catch (e) { bildir(e.message, true); }
}

async function resimleriYukle() {
  for (const g of S.sinif?.goruntuler || []) {
    if (resimOnbellek.has(g.id)) continue;
    resimOnbellek.set(g.id, '');
    try {
      const r = await fetch('/api/goruntu/' + g.id, { headers: { Authorization: 'Bearer ' + S.token } });
      if (!r.ok) continue;
      resimOnbellek.set(g.id, URL.createObjectURL(await r.blob()));
      const img = document.querySelector(`img[data-resim="${g.id}"]`); if (img) img.src = resimOnbellek.get(g.id);
    } catch { /* sonra */ }
  }
}

function sinifSayfasi() {
  const t = tahtaBul(S.sinifId), d = S.sinif;
  const ust = `<div class="icerik duz"><button class="geri" data-sekme="tahtalar">‹ Tahtalar</button>
    <div class="kart vurgu"><div class="etiket">SINIF</div><div class="buyuk">${kacis(t?.ad || '')}</div><div style="margin-top:8px">${durumRozeti(t)}</div>
    <div class="dugmeler">${tahtaDugmeleri(t, true)}</div></div>`;
  if (!d) return ust + '<div class="bos"><span class="donen" style="display:inline-block"></span></div></div>';
  const acik = t?.durum === 'acik', sahne = d.sahne || {};
  // araçlar yalnızca tahtayı açan öğretmende (ya da bilişim sorumlusunda); asıl denetim sunucuda
  const yetkili = acik && (t.acan_id === S.ben.ogretmen.id || S.ben.bilisim);
  const uyari = `<div class="alt" style="margin-top:8px;color:var(--sari)">${acik ? 'Bu tahtayı siz açmadınız. Araçlar yalnızca tahtayı açan öğretmende çalışır.' : 'Önce tahtayı açın.'}</div>`;
  const mesgul = k => S.mesgul.has('ekran:' + k);

  const araclar = `<div class="kart"><h3>Sınıf araçları</h3>
    <div class="alt">Geri sayım ve rastgele öğrenci tahtada tam ekran açılır.</div>
    ${!yetkili ? uyari
      : !sahne.acik ? `<div class="dugmeler"><button class="dugme turuncu kucuk" data-ekran="ac" ${mesgul('ac') ? 'disabled' : ''}>${mesgul('ac') ? '<span class="donen"></span>' : 'Araçları tahtada aç'}</button></div>`
      : `<label class="k">Geri sayım</label><div class="cipler">${[1, 3, 5, 10, 15, 20].map(dk => `<button data-ekran="sayac" data-dk="${dk}">${dk} dk</button>`).join('')}<button data-ekran="sayac_dur">Durdur</button></div>
        <label class="k">Rastgele öğrenci</label>
        ${sahne.secim ? `<div class="secilen-ad">${kacis(sahne.secim.ad)}${sahne.secim.no ? ` <span class="alt">No ${sahne.secim.no}</span>` : ''}</div>` : ''}
        <div class="cipler"><button data-ekran="sec">Öğrenci seç</button></div>
        <div class="dugmeler"><button class="dugme ikincil kucuk" data-ekran="kapat">Araçları kapat</button></div>`}</div>`;

  const sunum = `<div class="kart"><h3>Sunum ve kumanda</h3>
    <div class="alt">PDF, PowerPoint, Word ya da video dosyasını telefondan tahtaya gönderin. Slaytları telefondan değiştirin, tahta ekranını canlı izleyin.</div>
    ${!yetkili ? uyari
      : `<div class="dugmeler"><button class="dugme turuncu kucuk" data-eylem="sunumSec" ${S.yukleme ? 'disabled' : ''}>${S.yukleme ? `Gönderiliyor %${S.yukleme.yuzde}` : 'Dosya gönder'}</button>
        <button class="dugme kucuk" data-eylem="kumanda">Kumanda</button></div>
        <input type="file" id="sunumDosya" accept="${SUNUM_KABUL}" hidden>`}</div>`;

  const kamera = `<div class="kart"><h3>Doküman kamerası</h3>
    <div class="alt">Telefon kamerasını deftere ya da kitaba tutun, görüntü tahtada canlı görünür.</div>
    ${!yetkili ? uyari : '<div class="dugmeler"><button class="dugme kucuk" data-eylem="dokKamera">Kamerayı başlat</button></div>'}</div>`;

  const karekod = `<div class="kart"><h3>Karekodu tahtada aç</h3>
    <div class="alt">Kitaptaki ya da kâğıttaki karekodu telefonla okutun, bağlantısı tahtada açılsın.</div>
    ${!yetkili ? uyari
      : `<div class="dugmeler"><button class="dugme turuncu kucuk" data-eylem="qrTara">Karekod okut</button>
        <button class="dugme kucuk" data-eylem="qrFotoSec">Fotoğraftan oku</button></div>
        <input type="file" id="qrFoto" accept="image/*" hidden>`}</div>`;

  const kis = d.kisayollar || [];
  const kisayollar = !kis.length ? '' : `<div class="kart"><h3>Faydalı kısayollar</h3>
    <div class="alt">Dokunduğunuz adres tahtada açılır.</div>
    ${!yetkili ? uyari : `<div class="cipler">${kis.map(x => `<button data-kisayol="${x.id}" ${S.mesgul.has('kisayol') ? 'disabled' : ''}>${kacis(x.ad)}</button>`).join('')}</div>`}</div>`;

  const resimler = d.goruntuler || [];
  const ekran = `<div class="kart"><h3>Tahta ekranı ve notlar</h3>
    <div class="alt">Tahtadaki yazı ve çizimleri kaydedin, PDF olarak öğrencilerle paylaşın. Görüntüler 24 saat saklanır.</div>
    ${yetkili ? '' : uyari}
    <div class="dugmeler"><button class="dugme kucuk" data-eylem="ekranKaydet" ${yetkili && !mesgul('goruntu') ? '' : 'disabled'}>${mesgul('goruntu') ? '<span class="donen"></span>' : 'Ekranı kaydet'}</button>
      ${resimler.length ? `<button class="dugme turuncu kucuk" data-eylem="pdf" ${mesgul('pdf') ? 'disabled' : ''}>${mesgul('pdf') ? '<span class="donen"></span>' : `PDF paylaş (${resimler.length})`}</button>` : ''}</div>
    ${resimler.length ? `<div class="resimler">${resimler.map(g => `<img data-resim="${g.id}" src="${resimOnbellek.get(g.id) || ''}" alt="${saatYaz(g.zaman)}">`).join('')}</div>` : ''}</div>`;

  const og = d.ogrenciler || [];
  const kayitli = d.yoklamalar[S.yoklamaDers];
  const yoklama = `<div class="kart"><h3>Yoklama</h3>
    ${og.length ? `<label class="k" for="yoklamaDers">Ders saati</label>
      <select class="giris-alani kucuk" id="yoklamaDers">${d.zil.map(z => `<option value="${z.ders_no}" ${z.ders_no === S.yoklamaDers ? 'selected' : ''}>${z.ders_no}. ders · ${z.bas}–${z.bit}${d.yoklamalar[z.ders_no] ? ' ✓' : ''}</option>`).join('')}</select>
      <div class="alt" style="margin-top:8px">Gelmeyenlere dokunun. ${kayitli ? `Kaydedildi: ${saatYaz(kayitli.zaman)}` : ''}</div>
      <div class="ogrenciler">${og.map(o => `<button data-ogrenci="${o.id}" class="${S.yoklamaYok.has(o.id) ? 'yok' : ''}"><span class="no">${o.no ?? ''}</span>${kacis(adKisa(o.ad))}</button>`).join('')}</div>
      <div class="dugmeler"><button class="dugme turuncu" data-eylem="yoklamaKaydet">Kaydet · ${og.length - S.yoklamaYok.size} var, ${S.yoklamaYok.size} yok</button></div>`
      : '<div class="alt">Bu sınıfın öğrenci listesi yüklenmemiş. Okul yönetimi panelden ekleyebilir.</div>'}</div>`;

  const ariza = `<div class="kart"><h3>Arıza bildir</h3>
    <select class="giris-alani kucuk" id="arizaTur" style="margin-top:8px">${ARIZA_TURLERI.map(x => `<option ${x === S.arizaTur ? 'selected' : ''}>${x}</option>`).join('')}</select>
    <textarea class="giris-alani" id="arizaNot" maxlength="500" placeholder="Kısa açıklama (isteğe bağlı)" style="margin-top:8px">${kacis(S.arizaNot || '')}</textarea>
    <div class="dugmeler"><button class="dugme kucuk" data-eylem="arizaGonder">Bilişim sorumlusuna gönder</button></div></div>`;

  return ust + kisayollar + sunum + araclar + karekod + kamera + ekran + yoklama + ariza + '</div>';
}

async function kisayolAc(id) {
  if (S.mesgul.has('kisayol')) return;
  S.mesgul.add('kisayol'); ciz();
  try {
    const r = await api('/api/baglanti/' + S.sinifId, { kisayol_id: id });
    if (!r.ok) throw new Error(r.mesaj || 'Tahta yanıt vermedi.');
    bildir('Kısayol tahtada açılıyor.');
  } catch (e) { bildir(e.message, true); }
  finally { S.mesgul.delete('kisayol'); ciz(); }
  if (S.sekme === 'sinif') sinifYenile();
}

async function ekranIslem(islem, ek = {}) {
  const k = 'ekran:' + islem;
  if (S.mesgul.has(k)) return;
  S.mesgul.add(k); ciz();
  try {
    const r = await api('/api/ekran/' + S.sinifId, { islem, ...ek });
    if (r.sahne && S.sinif) S.sinif.sahne = r.sahne;
    if (r.ok === false) bildir(r.mesaj || 'Tahta yanıt vermedi.', true);
    else if (islem === 'ac') bildir('Araçlar tahtada açılıyor.');
  } catch (e) { bildir(e.message, true); }
  finally { S.mesgul.delete(k); ciz(); }
}

// ---- doküman kamerası (görüntüyü sunucu üzerinden tahtaya aktarır) ----
const dok = { akis: null, calisiyor: false, dondur: false };
async function dokKameraBaslat() {
  try {
    const r = await api('/api/ekran/' + S.sinifId, { islem: 'kamera' });
    if (r.ok === false) return bildir(r.mesaj || 'Tahta yanıt vermedi.', true);
    dok.akis = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  } catch (e) { return bildir(e.name === 'NotAllowedError' ? 'Kamera izni verilmedi.' : e.message || 'Kamera açılamadı.', true); }
  const kutu = document.createElement('div'); kutu.className = 'dok-kamera'; kutu.id = 'dokKutu';
  kutu.innerHTML = `<video playsinline muted autoplay></video><div class="bilgi" id="dokBilgi">Tahtaya aktarılıyor</div>
    <div class="alt-bar"><button class="dugme ikincil" id="dokDondur">Dondur</button><button class="dugme turuncu" id="dokDur">Bitir</button></div>`;
  document.body.append(kutu);
  const video = kutu.querySelector('video'); video.srcObject = dok.akis; await video.play().catch(() => {});
  kutu.querySelector('#dokDur').onclick = () => dokKameraDur(true);
  kutu.querySelector('#dokDondur').onclick = e => { dok.dondur = !dok.dondur; e.target.textContent = dok.dondur ? 'Devam' : 'Dondur'; $('#dokBilgi').textContent = dok.dondur ? 'Görüntü donduruldu' : 'Tahtaya aktarılıyor'; };
  dok.calisiyor = true; dok.dondur = false;
  const tuval = document.createElement('canvas'), cz = tuval.getContext('2d');
  while (dok.calisiyor) {
    const bas = performance.now();
    if (!dok.dondur && video.videoWidth) {
      const g = Math.min(1280, video.videoWidth), y = Math.round(g * video.videoHeight / video.videoWidth);
      tuval.width = g; tuval.height = y; cz.drawImage(video, 0, 0, g, y);
      const blob = await new Promise(r => tuval.toBlob(r, 'image/jpeg', 0.6));
      try { await api(`/api/ekran/${S.sinifId}/kare`, blob); }
      catch (e) { if (e.kod === 409 || e.kod === 403) { bildir(e.kod === 403 ? e.message : 'Tahtadaki kamera ekranı kapandı.', true); break; } }
    }
    await new Promise(r => setTimeout(r, Math.max(60, 350 - (performance.now() - bas))));
  }
  dokKameraDur(false);
}
function dokKameraDur(tahtaKapat) {
  dok.calisiyor = false;
  dok.akis?.getTracks().forEach(t => t.stop()); dok.akis = null;
  $('#dokKutu')?.remove();
  if (tahtaKapat) api('/api/ekran/' + S.sinifId, { islem: 'kapat' }).catch(() => {});
}

// ---- karekod okutup bağlantısını tahtada açma ----
const qr = { akis: null, tahtaId: null };
function qrKapat() { qr.akis?.getTracks().forEach(t => t.stop()); qr.akis = null; $('#qrKutu')?.remove(); }

/** Karekod metnini bağlantıya çevirir; bağlantı değilse null. */
function qrBaglanti(metin) {
  let m = metin.trim();
  if (/^www\.\S+$/i.test(m)) m = 'https://' + m;
  try { const u = new URL(m); return ['http:', 'https:'].includes(u.protocol) ? u : null; } catch { return null; }
}

/** Okunan adresi gösterir, onaylanınca tahtaya gönderir (kitap sayfasında birden çok karekod olabilir). */
function qrOnay(metin, tekrar) {
  const u = qrBaglanti(metin);
  if (u?.origin === location.origin) return bildir('Bu karekod Tahta Anahtarı\'na ait, tahtada açılamaz.', true);
  if (!u) return bildir('Bu karekodda internet bağlantısı yok.', true);
  const kutu = document.createElement('div'); kutu.className = 'dok-kamera'; kutu.id = 'qrKutu';
  kutu.innerHTML = `<div class="qr-onay"><div class="etiket">OKUNAN BAĞLANTI</div><div class="buyuk">${kacis(u.host)}</div><div class="adres">${kacis(u.href)}</div></div>
    <div class="alt-bar"><button class="dugme ikincil" id="qrTekrar">${tekrar ? 'Yeniden okut' : 'Vazgeç'}</button><button class="dugme turuncu" id="qrGonder">Tahtada aç</button></div>`;
  document.body.append(kutu);
  kutu.querySelector('#qrTekrar').onclick = () => { qrKapat(); if (tekrar) qrTara(); };
  kutu.querySelector('#qrGonder').onclick = async e => {
    const dugme = e.currentTarget;
    dugme.disabled = true; dugme.innerHTML = '<span class="donen"></span>';
    try {
      const r = await api('/api/baglanti/' + qr.tahtaId, { url: u.href });
      if (!r.ok) throw new Error(r.mesaj || 'Tahta yanıt vermedi.');
      qrKapat(); bildir('Bağlantı tahtada açılıyor.');
      if (S.sekme === 'sinif') sinifYenile();
    } catch (er) { bildir(er.message, true); dugme.disabled = false; dugme.textContent = 'Tahtada aç'; }
  };
}

async function qrTara() {
  if ($('#qrKutu')) return;
  qr.tahtaId = S.sinifId;
  const kutu = document.createElement('div'); kutu.className = 'dok-kamera'; kutu.id = 'qrKutu';
  kutu.innerHTML = `<video playsinline muted autoplay></video><div class="bilgi">Karekodu ekranın ortasına getirin</div>
    <div class="alt-bar"><button class="dugme ikincil">Vazgeç</button></div>`;
  kutu.querySelector('button').onclick = qrKapat;
  document.body.append(kutu);
  let akis;
  try {
    await jsQRYukle();
    akis = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (e) {
    if (kutu.isConnected) qrKapat();
    return bildir(e.name === 'NotAllowedError' ? 'Kamera izni verilmedi.' : 'Kamera açılamadı. "Fotoğraftan oku" ile deneyin.', true);
  }
  if (!kutu.isConnected) return akis.getTracks().forEach(t => t.stop()); // izin beklerken vazgeçildi
  qr.akis = akis;
  const video = kutu.querySelector('video'); video.srcObject = akis; await video.play().catch(() => {});
  const tuval = document.createElement('canvas'), cz = tuval.getContext('2d', { willReadFrequently: true });
  let sonHata = '';
  while (kutu.isConnected) {
    if (video.videoWidth) {
      const k = Math.min(video.videoWidth, video.videoHeight), b = Math.min(720, k); // ortadaki kare
      tuval.width = tuval.height = b;
      cz.drawImage(video, (video.videoWidth - k) / 2, (video.videoHeight - k) / 2, k, k, 0, 0, b, b);
      const sonuc = jsQR(cz.getImageData(0, 0, b, b).data, b, b);
      if (sonuc?.data) {
        const u = qrBaglanti(sonuc.data);
        if (u && u.origin !== location.origin) { navigator.vibrate?.(60); qrKapat(); return qrOnay(sonuc.data, true); }
        if (sonuc.data !== sonHata) { sonHata = sonuc.data; qrOnay(sonuc.data); } // uyarır, taramayı sürdürür
      }
    }
    await new Promise(r => setTimeout(r, 80));
  }
}

async function qrFotoOku(dosya) {
  if (!dosya) return;
  qr.tahtaId = S.sinifId;
  try {
    await jsQRYukle();
    const bmp = await createImageBitmap(dosya);
    const tuval = document.createElement('canvas'), cz = tuval.getContext('2d', { willReadFrequently: true });
    for (const enBuyuk of [1000, 1800, 500]) { // tek boyutta okunmayan kod başka boyutta okunabiliyor
      const o = Math.min(1, enBuyuk / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * o), h = Math.round(bmp.height * o);
      tuval.width = w; tuval.height = h; cz.fillStyle = '#fff'; cz.fillRect(0, 0, w, h); cz.drawImage(bmp, 0, 0, w, h);
      const sonuc = jsQR(cz.getImageData(0, 0, w, h).data, w, h);
      if (sonuc?.data) return qrOnay(sonuc.data);
    }
    bildir('Fotoğrafta karekod bulunamadı. Daha yakından çekin.', true);
  } catch { bildir('Fotoğraf okunamadı.', true); }
}

// ---- tahta ekranını PDF yapma ----
async function jpegYap(id) {
  const r = await fetch('/api/goruntu/' + id, { headers: { Authorization: 'Bearer ' + S.token } });
  if (!r.ok) throw new Error('Bir görüntünün süresi dolmuş.');
  const bmp = await createImageBitmap(await r.blob());
  const g = Math.min(2000, bmp.width), y = Math.round(g * bmp.height / bmp.width);
  const c = document.createElement('canvas'); c.width = g; c.height = y;
  const cz = c.getContext('2d'); cz.fillStyle = '#fff'; cz.fillRect(0, 0, g, y); cz.drawImage(bmp, 0, 0, g, y);
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.85));
  return { veri: new Uint8Array(await blob.arrayBuffer()), g, y };
}

/** JPEG sayfalarından PDF üretir (her görüntü bir sayfa). */
function pdfYap(sayfalar) {
  const enc = new TextEncoder(), parcalar = [], konum = [];
  let boyut = 0;
  const yaz = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parcalar.push(b); boyut += b.length; };
  const nesne = (no, govde, akis) => {
    konum[no] = boyut;
    yaz(`${no} 0 obj\n${govde}\n`);
    if (akis) { yaz('stream\n'); yaz(akis); yaz('\nendstream\n'); }
    yaz('endobj\n');
  };
  yaz('%PDF-1.4\n'); yaz(new Uint8Array([37, 226, 227, 207, 211, 10]));
  const n = sayfalar.length;
  nesne(1, '<< /Type /Catalog /Pages 2 0 R >>');
  nesne(2, `<< /Type /Pages /Kids [${sayfalar.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${n} >>`);
  sayfalar.forEach((s, i) => {
    const W = 842, H = Math.round(842 * s.y / s.g), p = 3 + i * 3;
    const icerik = enc.encode(`q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`);
    nesne(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`);
    nesne(p + 1, `<< /Length ${icerik.length} >>`, icerik);
    nesne(p + 2, `<< /Type /XObject /Subtype /Image /Width ${s.g} /Height ${s.y} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${s.veri.length} >>`, s.veri);
  });
  const toplam = 3 + n * 3, xref = boyut;
  yaz(`xref\n0 ${toplam}\n0000000000 65535 f \n`);
  for (let i = 1; i < toplam; i++) yaz(`${String(konum[i]).padStart(10, '0')} 00000 n \n`);
  yaz(`trailer\n<< /Size ${toplam} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parcalar, { type: 'application/pdf' });
}

async function pdfPaylas() {
  const k = 'ekran:pdf';
  if (S.mesgul.has(k)) return;
  S.mesgul.add(k); ciz();
  try {
    const sayfalar = [];
    for (const g of S.sinif.goruntuler) sayfalar.push(await jpegYap(g.id));
    const t = tahtaBul(S.sinifId), tarih = trSimdi().d.toISOString().slice(0, 10);
    const dosya = new File([pdfYap(sayfalar)], `${(t?.ad || 'tahta').replace(/[^\wçğıöşüÇĞİÖŞÜ-]+/g, '_')}-${tarih}.pdf`, { type: 'application/pdf' });
    if (navigator.canShare?.({ files: [dosya] })) {
      try { await navigator.share({ files: [dosya], title: `${t?.ad || ''} tahta notları` }); } catch (e) { if (e.name !== 'AbortError') throw e; }
    } else {
      const a = document.createElement('a'); a.href = URL.createObjectURL(dosya); a.download = dosya.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
    }
  } catch (e) { bildir(e.message, true); }
  finally { S.mesgul.delete(k); ciz(); }
}

// ---- sunum gönderme ----
const SUNUM_KABUL = '.pdf,.ppt,.pptx,.pps,.ppsx,.odp,.doc,.docx,.odt,.xls,.xlsx,.ods,.png,.jpg,.jpeg,.gif,.webp,.mp4,.webm,.mp3';
function sunumGonder(dosya) {
  if (!dosya) return;
  if (dosya.size > 40e6) return bildir('Dosya en çok 40 MB olabilir.', true);
  const tahtaId = S.sinifId;
  S.yukleme = { yuzde: 0 }; ciz();
  const x = new XMLHttpRequest();
  x.open('POST', `/api/sunum/${tahtaId}?ad=${encodeURIComponent(dosya.name)}`);
  x.setRequestHeader('Authorization', 'Bearer ' + S.token);
  x.setRequestHeader('Content-Type', 'application/octet-stream');
  x.upload.onprogress = e => {
    if (!e.lengthComputable || !S.yukleme) return;
    S.yukleme.yuzde = Math.round(e.loaded * 100 / e.total);
    const d = $('[data-eylem="sunumSec"]'); if (d) d.textContent = `Gönderiliyor %${S.yukleme.yuzde}`;
  };
  const bitti = (hataMesaji, j = {}) => {
    S.yukleme = null; ciz();
    if (hataMesaji) return bildir(hataMesaji, true);
    if (j.ok === false) return bildir(j.mesaj || 'Tahta yanıt vermedi.', true);
    bildir('Dosya tahtaya gönderildi, birkaç saniye içinde açılır.');
    kumandaAc(tahtaId);
  };
  x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch { /* boş */ } x.status >= 400 ? bitti(j.hata || 'Dosya gönderilemedi.') : bitti(null, j); };
  x.onerror = () => bitti('Bağlantı koptu, dosya gönderilemedi.');
  x.send(dosya);
}

// ---- kumanda ve canlı önizleme ----
// Önizleme veri harcar (sunucunun aylık kotası sınırlı): kapalı başlar, süre dolunca kendiliğinden durur.
const ONIZLEME_SURE = 120_000;
const kum = { acik: false, tahtaId: null, seq: '', izle: false, bitis: 0 };
function kumandaAc(tahtaId = S.sinifId) {
  if ($('#kumKutu')) return;
  Object.assign(kum, { acik: true, tahtaId, seq: '', izle: false, bitis: 0 });
  const t = tahtaBul(tahtaId);
  const kutu = document.createElement('div'); kutu.className = 'kumanda'; kutu.id = 'kumKutu';
  kutu.innerHTML = `<div class="kum-ust"><b>${kacis(t?.ad || '')} · Kumanda</b><button id="kumIzle"></button><button id="kumKapat">Kapat</button></div>
    <div class="onizleme" id="kumAlan"><img id="kumResim" alt=""><div class="bekle" id="kumBekle"></div></div>
    <div class="kum-not">Önizleme açıkken görüntüye dokunarak tahtada tıklayabilirsiniz.</div>
    <div class="kum-ana"><button data-tus="onceki">‹ Önceki</button><button data-tus="sonraki" class="ileri">Sonraki ›</button></div>
    <div class="kum-izgara"><button data-tus="bas">Başa dön</button><button data-tus="siyah">Siyah ekran</button><button data-tus="kapat">Sunumu kapat</button>
      <button data-tus="ses_azalt">Ses −</button><button data-tus="sessiz">Sessiz</button><button data-tus="ses_art">Ses +</button></div>`;
  document.body.append(kutu);
  kutu.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b?.id === 'kumKapat') return kumandaKapat();
    if (b?.id === 'kumIzle') return onizlemeAyarla(!kum.izle);
    if (e.target.id === 'kumBekle' && !kum.izle) return onizlemeAyarla(true);
    if (b?.dataset.tus) { navigator.vibrate?.(25); return kumandaGonder({ tus: b.dataset.tus }); }
    const img = $('#kumResim');
    if (e.target === img && img.naturalWidth) {
      const r = img.getBoundingClientRect(), o = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
      const w = img.naturalWidth * o, h = img.naturalHeight * o;
      const x = (e.clientX - r.left - (r.width - w) / 2) / w, y = (e.clientY - r.top - (r.height - h) / 2) / h;
      if (x < 0 || x > 1 || y < 0 || y > 1) return;
      navigator.vibrate?.(25); noktaGoster(e.clientX - $('#kumAlan').getBoundingClientRect().left, e.clientY - $('#kumAlan').getBoundingClientRect().top);
      kumandaGonder({ tikla: { x, y } });
    }
  });
  onizlemeAyarla(false);
}
function onizlemeAyarla(acik, mesaj = 'Tahta ekranını görmek için buraya dokunun.') {
  kum.izle = acik; kum.bitis = Date.now() + ONIZLEME_SURE;
  if (!$('#kumKutu')) return;
  $('#kumIzle').textContent = acik ? 'Önizlemeyi durdur' : 'Önizlemeyi başlat';
  $('#kumBekle').textContent = acik ? 'Tahta ekranı yükleniyor…' : mesaj;
  $('#kumBekle').style.display = 'grid'; $('#kumResim').style.visibility = acik ? '' : 'hidden';
  if (acik) { kum.seq = ''; onizlemeDongu(); }
}
function noktaGoster(x, y) {
  const n = document.createElement('span'); n.className = 'nokta'; n.style.left = x + 'px'; n.style.top = y + 'px';
  $('#kumAlan')?.append(n); setTimeout(() => n.remove(), 600);
}
function kumandaKapat() { kum.acik = kum.izle = false; $('#kumKutu')?.remove(); }
async function kumandaGonder(govde) {
  try {
    const r = await api('/api/kumanda/' + kum.tahtaId, govde);
    if (r.ok === false) bildir(r.mesaj || 'Tahta yanıt vermedi.', true);
    else if (govde.tus === 'kapat') bildir('Sunum kapatıldı.');
  } catch (e) { bildir(e.message, true); }
}
async function onizlemeDongu() {
  if (onizlemeDongu.calisiyor) return;
  onizlemeDongu.calisiyor = true;
  while (kum.acik && kum.izle) {
    if (document.hidden || Date.now() > kum.bitis) { onizlemeAyarla(false, 'Önizleme durdu. Sürdürmek için buraya dokunun.'); break; }
    try {
      const r = await fetch(`/api/onizleme/${kum.tahtaId}?seq=${kum.seq}`, { headers: { Authorization: 'Bearer ' + S.token } });
      if (!kum.acik || !kum.izle) break;
      if ((r.headers.get('content-type') || '').startsWith('image/')) {
        kum.seq = r.headers.get('x-seq') || '';
        const img = $('#kumResim'), eski = img.src;
        img.onload = () => { if (eski.startsWith('blob:')) URL.revokeObjectURL(eski); };
        img.src = URL.createObjectURL(await r.blob());
        $('#kumBekle').style.display = 'none';
      } else {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { $('#kumBekle').textContent = j.hata || 'Önizleme alınamadı.'; $('#kumBekle').style.display = 'grid'; await new Promise(z => setTimeout(z, 4000)); }
      }
    } catch { await new Promise(z => setTimeout(z, 2000)); }
  }
  onizlemeDongu.calisiyor = false;
}

// ---- ders hatırlatma bildirimi ----
const bildirimDestek = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
function bildirimKarti() {
  if (ortakMi()) return '';
  const ios = /iphone|ipad/i.test(navigator.userAgent);
  const kurulu = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const dk = S.ben.bildirim_dk;
  let govde;
  if (!bildirimDestek()) govde = `<div class="alt">${ios && !kurulu ? 'iPhone\'da bildirim için önce uygulamayı ana ekrana ekleyin, sonra ana ekrandaki simgeden açın.' : 'Bu tarayıcı bildirimleri desteklemiyor.'}</div>`;
  else if (Notification.permission === 'denied') govde = '<div class="alt">Bildirim izni kapalı. Telefon ayarlarından bu uygulamaya bildirim izni verin.</div>';
  else govde = `<div class="alt">${dk ? `Açık: her dersten ${dk} dk önce bildirim gelir.` : 'Kapalı. Açarsanız her dersten önce sınıf ve ders adıyla bildirim gelir.'}</div>
    <label class="k" for="bildirimDk">Ne kadar önce?</label>
    <select class="giris-alani kucuk" id="bildirimDk">${[3, 5, 10, 15].map(x => `<option value="${x}" ${x === (dk || 5) ? 'selected' : ''}>${x} dakika önce</option>`).join('')}</select>
    <div class="dugmeler">${dk ? '<button class="dugme ikincil kucuk" data-eylem="bildirimDene">Deneme bildirimi</button><button class="dugme tehlike kucuk" data-eylem="bildirimKapat">Kapat</button>'
      : '<button class="dugme turuncu kucuk" data-eylem="bildirimAc">Bildirimleri aç</button>'}</div>`;
  return `<div class="kart"><div style="font-weight:700">Ders hatırlatma</div>${govde}</div>`;
}
async function bildirimAc() {
  const dk = Number($('#bildirimDk')?.value) || 5;
  try {
    if (await Notification.requestPermission() !== 'granted') { ciz(); return bildir('Bildirim izni verilmedi.', true); }
    const kayit = await navigator.serviceWorker.ready;
    let abone = await kayit.pushManager.getSubscription();
    if (!abone) {
      const { acik } = await api('/api/push/anahtar');
      abone = await kayit.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b2buf(acik) });
    }
    await api('/api/push/abone', { ...abone.toJSON(), dk });
    bildir(`Ders hatırlatma açıldı: derslerden ${dk} dk önce.`);
    await yenile();
  } catch (e) { bildir(e.message || 'Bildirim açılamadı.', true); }
}
async function bildirimKapat() {
  try {
    const abone = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    await api('/api/push/sil', abone ? { endpoint: abone.endpoint } : {});
    await abone?.unsubscribe();
    bildir('Ders hatırlatma kapatıldı.');
    await yenile();
  } catch (e) { bildir(e.message, true); }
}

function kodSayfasi() {
  if (S.kameraAcik) {
    return `<div class="icerik duz"><h2 style="margin-top:calc(env(safe-area-inset-top) + 8px)">Tahtadaki karekodu okutun</h2>
      <div class="kamera"><video id="kameraVideo" playsinline muted></video><div class="cerceve"></div></div>
      <button class="dugme ikincil tam" data-eylem="kameraKapat">Vazgeç</button></div>`;
  }
  const secenekler = S.ben.tahtalar.map(t => `<option value="${t.id}" ${S.kod?.tahtaId === t.id ? 'selected' : ''}>${kacis(t.ad)}</option>`).join('');
  const sonuc = S.kod?.sonuc
    ? `<div class="kart" style="text-align:center"><div class="etiket">${kacis(tahtaBul(S.kod.tahtaId)?.ad || 'Tahta')} İÇİN KOD</div>
        <div class="kod-kutu">${[...S.kod.sonuc].map(c => `<span>${c}</span>`).join('')}</div>
        <div class="alt">Bu kodu tahtadaki tuş takımına yazın. Kod yalnızca ekrandaki sayı için geçerlidir.</div></div>` : '';
  return `<div class="icerik duz"><h2 style="margin-top:calc(env(safe-area-inset-top) + 8px)">İnternetsiz açma</h2>
    ${sonuc}
    <div class="kart">
      <div class="alt">Tahtanın interneti yoksa kilit ekranındaki karekodu okutun. Telefonunuzun internete bağlı olması gerekmez.</div>
      <div class="dugmeler"><button class="dugme turuncu" data-eylem="kamera">${IKON.kod} Karekodu okut</button></div>
      <label class="k" for="kodTahta">Ya da elle girin: tahta</label>
      <select class="giris-alani" id="kodTahta">${secenekler}</select>
      <label class="k" for="kodNonce">Tahtada yazan 6 haneli sayı</label>
      <input class="giris-alani nonce" id="kodNonce" inputmode="numeric" maxlength="6" placeholder="000000" value="${kacis(S.kod?.nonce || '')}">
      <div class="dugmeler"><button class="dugme" data-eylem="kodHesapla">Kodu göster</button></div>
    </div></div>`;
}

function programSayfasi() {
  const bugun = trSimdi().gun;
  const gun = S.programGun ?? (bugun > 5 ? 1 : bugun);
  const dersler = S.ben.hafta.filter(d => d.gun === gun);
  return `<div class="icerik duz"><h2 style="margin-top:calc(env(safe-area-inset-top) + 8px)">Haftalık programım</h2>
    <div class="gunler">${[1, 2, 3, 4, 5].map(g => `<button data-gun="${g}" class="${g === gun ? 'secili' : ''}">${GUNLER[g].slice(0, 3)}</button>`).join('')}</div>
    ${dersler.length ? `<div class="kart liste">${dersler.map(d => `<div class="oge"><div class="saat"><b>${d.bas}</b>${d.bit}</div>
      <div class="orta"><div class="baslik">${kacis(d.sinif)}</div><div class="alt">${d.ders_no}. ders · ${kacis(d.ders)}</div></div></div>`).join('')}</div>`
      : `<div class="bos">${GUNLER[gun]} günü dersiniz yok.</div>`}
    <div class="alt" style="text-align:center">Toplam ${S.ben.hafta.length} ders saati</div></div>`;
}

function ayarSayfasi() {
  const ios = /iphone|ipad/i.test(navigator.userAgent);
  const kurulu = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  return `<div class="icerik duz"><h2 style="margin-top:calc(env(safe-area-inset-top) + 8px)">Ayarlar</h2>
    <div class="kart"><div class="baslik" style="font-weight:700">${kacis(adKisa(gorunenAd()))}</div><div class="alt">${ortakMi() ? `Ortak hesap: ${kacis(adKisa(S.ben.ogretmen.ad))}${S.ben.ogretmen.saat ? ' · ' + S.ben.ogretmen.saat : ''}` : kacis(S.ben.ogretmen.brans || 'Öğretmen')} · ${kacis(S.ben.okul)}</div></div>
    <div class="kart"><div style="font-weight:700">Face ID / parmak izi</div>
      <div class="alt">${S.ben.anahtar_sayisi ? `Etkin (${S.ben.anahtar_sayisi} cihaz). Tahtayı açarken sorulur.` : 'Etkin değil. Tahta, telefonu eline alan herkes tarafından açılabilir.'}</div>
      <div class="dugmeler"><button class="dugme ${S.ben.anahtar_sayisi ? 'ikincil' : 'turuncu'} kucuk" data-eylem="anahtar">${IKON.parmak} ${S.ben.anahtar_sayisi ? 'Bu cihazı ekle' : 'Etkinleştir'}</button></div></div>
    ${bildirimKarti()}
    ${kurulu ? '' : `<div class="kart"><div style="font-weight:700">Ana ekrana ekleyin</div>
      <div class="alt">${ios ? 'Safari\'de alttaki Paylaş düğmesine, sonra "Ana Ekrana Ekle"ye dokunun.' : 'Tarayıcı menüsünden "Ana ekrana ekle" ya da "Uygulamayı yükle"yi seçin.'} Uygulama gibi açılır ve internetsiz kod çevrimdışı da çalışır.</div></div>`}
    <div class="kart"><div style="font-weight:700">Bu cihazın bağlantısını kaldır</div>
      <div class="alt">Yeniden bağlanmak için okul yönetiminden yeni davet kodu gerekir.</div>
      <div class="dugmeler"><button class="dugme tehlike kucuk" data-eylem="cikis">Bağlantıyı kaldır</button></div></div>
  </div>`;
}

function menu() {
  const m = [['ana', 'Ana sayfa', IKON.ev], ['tahtalar', 'Tahtalar', IKON.tahta], ['kod', 'Kod', IKON.kod, true], ['program', 'Program', IKON.takvim], ['ayarlar', 'Ayarlar', IKON.ayar]];
  return `<nav class="menu">${m.map(([k, ad, ik, orta]) => `<button data-sekme="${k}" class="${S.sekme === k || (k === 'tahtalar' && S.sekme === 'sinif') ? 'secili' : ''} ${orta ? 'orta-dugme' : ''}">${orta ? `<span class="daire">${ik}</span>` : ik}${ad}</button>`).join('')}</nav>`;
}

function ciz() {
  const kok = $('#uygulama');
  if (!S.token) return (kok.innerHTML = girisEkrani());
  if (!S.ben) return (kok.innerHTML = '<div class="yukleniyor">Yükleniyor…</div>');
  const odak = document.activeElement?.id, imlec = document.activeElement?.selectionStart;
  if (S.kameraAcik && $('#kameraVideo')) return; // kamera açıkken ekranı yeniden çizme
  const sayfa = { ana: anaSayfa, tahtalar: tahtalarSayfasi, sinif: sinifSayfasi, kod: kodSayfasi, program: programSayfasi, ayarlar: ayarSayfasi }[S.sekme] || anaSayfa;
  kok.innerHTML = sayfa() + menu();
  if (odak && $('#' + odak)) { const el = $('#' + odak); el.focus(); try { el.setSelectionRange(imlec, imlec); } catch { /* select */ } }
}

// ---------- olaylar ----------
document.addEventListener('submit', e => {
  if (e.target.id === 'eslestirForm') { e.preventDefault(); eslestir($('#davetKod').value); }
  if (e.target.id === 'adForm') {
    e.preventDefault();
    const ad = $('#kisiAd').value.trim();
    if (ad.length < 3) return bildir('Adınızı ve soyadınızı yazın.', true);
    eslestir(S.adGerekli.davet, ad);
  }
});

document.addEventListener('change', e => {
  if (e.target.id === 'arizaTur') S.arizaTur = e.target.value;
  if (e.target.id === 'sunumDosya') { sunumGonder(e.target.files[0]); e.target.value = ''; }
  if (e.target.id === 'qrFoto') { qrFotoOku(e.target.files[0]); e.target.value = ''; }
  if (e.target.id === 'bildirimDk' && S.ben.bildirim_dk) bildirimAc();
  if (e.target.id === 'yoklamaDers') {
    S.yoklamaDers = Number(e.target.value);
    S.yoklamaYok = new Set(S.sinif.yoklamalar[S.yoklamaDers]?.yoklar || []);
    ciz();
  }
});

document.addEventListener('input', e => {
  if (e.target.id === 'arama') { S.arama = e.target.value; ciz(); }
  if (e.target.id === 'arizaNot') S.arizaNot = e.target.value;
  if (e.target.id === 'kodNonce') e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
});

document.addEventListener('click', async e => {
  const el = e.target.closest('button');
  if (!el) return;
  if (el.dataset.sekme) {
    if (S.kameraAcik) { kameraKapat(); S.kameraAcik = false; }
    S.sekme = el.dataset.sekme; ciz(); scrollTo(0, 0);
    if (S.sekme === 'ana' || S.sekme === 'tahtalar') yenile();
    return;
  }
  if (el.dataset.komut) return komut(Number(el.dataset.tahta), el.dataset.komut).then(() => { if (S.sekme === 'sinif') sinifYenile(); });
  if (el.dataset.sinif) return sinifAc(Number(el.dataset.sinif));
  if (el.dataset.ekran) {
    const ne = el.dataset.ekran;
    return ekranIslem(ne, ne === 'sayac' ? { dk: Number(el.dataset.dk) } : {});
  }
  if (el.dataset.kisayol) return kisayolAc(Number(el.dataset.kisayol));
  if (el.dataset.ogrenci) {
    const id = Number(el.dataset.ogrenci);
    S.yoklamaYok.has(id) ? S.yoklamaYok.delete(id) : S.yoklamaYok.add(id);
    return ciz();
  }
  if (el.dataset.arizaCoz) {
    try { await api(`/api/ariza/${el.dataset.arizaCoz}/coz`, {}); bildir('Arıza kapatıldı.'); yenile(); } catch (er) { bildir(er.message, true); }
    return;
  }
  if (el.dataset.kodTahta) { S.kod = { tahtaId: Number(el.dataset.kodTahta) }; S.sekme = 'kod'; return ciz(); }
  if (el.dataset.gun) { S.programGun = Number(el.dataset.gun); return ciz(); }
  switch (el.dataset.eylem) {
    case 'anahtar': return anahtarEkle();
    case 'dokKamera': return dokKameraBaslat();
    case 'qrTara': return qrTara();
    case 'qrFotoSec': return $('#qrFoto')?.click();
    case 'sunumSec': return $('#sunumDosya')?.click();
    case 'kumanda': return kumandaAc();
    case 'bildirimAc': return bildirimAc();
    case 'bildirimKapat': return bildirimKapat();
    case 'bildirimDene':
      try { const r = await api('/api/push/dene', {}); r.ok ? bildir('Deneme bildirimi gönderildi.') : bildir(r.mesaj, true); } catch (er) { bildir(er.message, true); }
      return;
    case 'pdf': return pdfPaylas();
    case 'ekranKaydet': {
      S.mesgul.add('ekran:goruntu'); ciz();
      try {
        const r = await api(`/api/ekran/${S.sinifId}/goruntu`, {});
        if (r.ok) { bildir('Tahta ekranı kaydedildi.'); await sinifYenile(); } else bildir(r.mesaj, true);
      } catch (er) { bildir(er.message, true); }
      finally { S.mesgul.delete('ekran:goruntu'); ciz(); }
      return;
    }
    case 'yoklamaKaydet':
      try {
        const r = await api('/api/yoklama', { tahta_id: S.sinifId, ders_no: S.yoklamaDers, yoklar: [...S.yoklamaYok] });
        bildir(`Yoklama kaydedildi: ${r.mevcut} var, ${r.yok} yok.`); sinifYenile();
      } catch (er) { bildir(er.message, true); }
      return;
    case 'arizaGonder':
      try {
        await api('/api/ariza', { tahta_id: S.sinifId, tur: $('#arizaTur').value, aciklama: $('#arizaNot').value });
        S.arizaNot = ''; $('#arizaNot').value = ''; bildir('Arıza bildirildi. Teşekkürler.');
      } catch (er) { bildir(er.message, true); }
      return;
    case 'kamera': return kameraAc();
    case 'kameraKapat': kameraKapat(); S.kameraAcik = false; return ciz();
    case 'kodHesapla': {
      const n = $('#kodNonce').value;
      if (!/^\d{6}$/.test(n)) return bildir('Tahtada yazan 6 haneli sayıyı girin.', true);
      return kodGoster(Number($('#kodTahta').value), n);
    }
    case 'cikis':
      if (!confirm('Bu cihazın bağlantısı kaldırılsın mı?')) return;
      try { await api('/api/cikis', {}); } catch { /* çevrimdışıysa yine de çık */ }
      return cikisYap();
  }
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) yenile(); });
setInterval(() => { if (!document.hidden && (S.sekme === 'ana' || S.sekme === 'tahtalar')) yenile(); }, 10_000);

// ---------- başlangıç ----------
(function basla() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (!S.token && p.get('davet')) setTimeout(() => eslestir(p.get('davet')), 50);
  if (location.pathname === '/k' && p.get('t') && /^\d{6}$/.test(p.get('n') || '')) {
    if (S.token) kodGoster(Number(p.get('t')), p.get('n'));
    history.replaceState(null, '', '/');
  }
  ciz();
  yenile();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
