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
  const r = await fetch(yol, {
    method: govde === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(S.token && { Authorization: 'Bearer ' + S.token }) },
    body: govde === undefined ? undefined : JSON.stringify(govde)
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
async function kodHesapla(gizliHex, tahtaId, nonce) {
  const anahtar = new Uint8Array(gizliHex.match(/../g).map(h => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', anahtar, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${tahtaId}:${nonce}`)));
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

async function kameraAc() {
  try {
    if (!window.jsQR) await new Promise((ok, red) => { const s = document.createElement('script'); s.src = '/lib/jsQR.js'; s.onload = ok; s.onerror = red; document.head.append(s); });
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
      <div class="dugmeler">${tahtaDugmeleri(t, true)}</div></div>`;
  } else {
    html += `<div class="kart vurgu"><div class="etiket">BUGÜN</div><div class="buyuk">${dersler.length ? 'Bugünkü dersleriniz bitti' : 'Bugün dersiniz yok'}</div>
      <div class="alt">Başka bir tahtayı açmak için "Tahtalar" sekmesini kullanın.</div></div>`;
  }
  if (S.ben.anahtar_sayisi === 0 && biyometrikVar()) {
    html += `<div class="kart ipucu"><div class="baslik">Face ID / parmak izi ile açın</div>
      <div class="alt">Telefonunuz başkasının elindeyken tahtanızı kimse açamasın. Bir kez etkinleştirmeniz yeterli.</div>
      <div class="dugmeler"><button class="dugme turuncu kucuk" data-eylem="anahtar">${IKON.parmak} Etkinleştir</button></div></div>`;
  }
  if (dersler.length) {
    html += `<h2>Bugünkü derslerim</h2><div class="kart liste">${dersler.map(d => {
      const t = tahtaBul(d.tahta_id), gecti = dk >= dakika(d.bit), su = d === simdiki;
      return `<div class="oge ${su ? 'simdi' : ''} ${gecti ? 'gecti' : ''}"><div class="saat"><b>${d.bas}</b>${d.bit}</div>
        <div class="orta"><div class="baslik">${kacis(d.sinif)} · ${kacis(d.ders)}</div><div>${durumRozeti(t)}</div></div></div>`;
    }).join('')}</div>`;
  }
  return ustBant() + `<div class="icerik">${html}</div>`;
}

function tahtalarSayfasi() { return tahtaListesi('Tüm tahtalar', true); }

function tahtaListesi(baslik, ust = false) {
  const q = S.arama.toLocaleLowerCase('tr-TR');
  const liste = S.ben.tahtalar.filter(t => !q || `${t.ad} ${t.sinif}`.toLocaleLowerCase('tr-TR').includes(q));
  return `<div class="icerik duz" style="${ust ? '' : 'margin-top:0;padding-top:0'}"><h2 style="margin-top:${ust ? 'calc(env(safe-area-inset-top) + 8px)' : '4px'}">${baslik}</h2>
    <input class="arama" id="arama" placeholder="Sınıf ara (örn. 6-A)" value="${kacis(S.arama)}">
    ${liste.length ? `<div class="kart liste">${liste.map(t => `<div class="oge"><div class="orta"><div class="baslik">${kacis(t.ad)}</div>${durumRozeti(t)}</div>
      <div style="display:flex;gap:6px">${tahtaDugmeleri(t)}</div></div>`).join('')}</div>` : '<div class="bos">Tahta bulunamadı.</div>'}
  </div>`;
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
    ${kurulu ? '' : `<div class="kart"><div style="font-weight:700">Ana ekrana ekleyin</div>
      <div class="alt">${ios ? 'Safari\'de alttaki Paylaş düğmesine, sonra "Ana Ekrana Ekle"ye dokunun.' : 'Tarayıcı menüsünden "Ana ekrana ekle" ya da "Uygulamayı yükle"yi seçin.'} Uygulama gibi açılır ve internetsiz kod çevrimdışı da çalışır.</div></div>`}
    <div class="kart"><div style="font-weight:700">Bu cihazın bağlantısını kaldır</div>
      <div class="alt">Yeniden bağlanmak için okul yönetiminden yeni davet kodu gerekir.</div>
      <div class="dugmeler"><button class="dugme tehlike kucuk" data-eylem="cikis">Bağlantıyı kaldır</button></div></div>
  </div>`;
}

function menu() {
  const m = [['ana', 'Ana sayfa', IKON.ev], ['tahtalar', 'Tahtalar', IKON.tahta], ['kod', 'Kod', IKON.kod, true], ['program', 'Program', IKON.takvim], ['ayarlar', 'Ayarlar', IKON.ayar]];
  return `<nav class="menu">${m.map(([k, ad, ik, orta]) => `<button data-sekme="${k}" class="${S.sekme === k ? 'secili' : ''} ${orta ? 'orta-dugme' : ''}">${orta ? `<span class="daire">${ik}</span>` : ik}${ad}</button>`).join('')}</nav>`;
}

function ciz() {
  const kok = $('#uygulama');
  if (!S.token) return (kok.innerHTML = girisEkrani());
  if (!S.ben) return (kok.innerHTML = '<div class="yukleniyor">Yükleniyor…</div>');
  const odak = document.activeElement?.id, imlec = document.activeElement?.selectionStart;
  if (S.kameraAcik && $('#kameraVideo')) return; // kamera açıkken ekranı yeniden çizme
  const sayfa = { ana: anaSayfa, tahtalar: tahtalarSayfasi, kod: kodSayfasi, program: programSayfasi, ayarlar: ayarSayfasi }[S.sekme] || anaSayfa;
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

document.addEventListener('input', e => {
  if (e.target.id === 'arama') { S.arama = e.target.value; ciz(); }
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
  if (el.dataset.komut) return komut(Number(el.dataset.tahta), el.dataset.komut);
  if (el.dataset.kodTahta) { S.kod = { tahtaId: Number(el.dataset.kodTahta) }; S.sekme = 'kod'; return ciz(); }
  if (el.dataset.gun) { S.programGun = Number(el.dataset.gun); return ciz(); }
  switch (el.dataset.eylem) {
    case 'anahtar': return anahtarEkle();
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
