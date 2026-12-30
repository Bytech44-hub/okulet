#!/usr/bin/env python3
"""Tahta Anahtarı – Pardus akıllı tahta ajanı.

Tahta açılışta kilitlenir. Öğretmenin telefonundan gelen komutla ya da internet yokken
karekod + 6 haneli kodla açılır; ders bitince ya da süre dolunca kendiliğinden kilitlenir.
Yalnızca Python standart kütüphanesi, tkinter ve gömülü segno (karekod) kullanılır.
"""
import argparse
import collections
import datetime as dt
import hashlib
import hmac
import json
import os
import queue
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import zipfile
import zlib

SURUM = '0.4.2'
DIZIN = os.environ.get('TAHTA_DIZIN') or os.path.join(os.path.expanduser('~'), '.config', 'tahta-anahtari')
AYAR_DOSYASI = os.path.join(DIZIN, 'ayar.json')
VERI_DOSYASI = os.path.join(DIZIN, 'veri.json')
OLAY_DOSYASI = os.path.join(DIZIN, 'olaylar.json')
GUNCELLEME_DOSYASI = os.path.join(DIZIN, 'guncelleme.json')
OTOKAPANIS_DOSYASI = os.path.join(DIZIN, 'otokapanis.json')
SUNUM_DIZIN = os.path.join(DIZIN, 'sunum')
TARAYICI_DIZIN = os.path.join(DIZIN, 'tarayici')  # gösterim için ayrı profil: kendi açtığımız pencereyi kapatabilelim

GUNLER = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar']
AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']

NONCE_OMRU = 120          # sn: ekrandaki sayı bu sürede bir değişir
HATALI_SINIR = 5          # bu kadar yanlış koddan sonra tuş takımı 60 sn kilitlenir
VARSAYILAN_ACIK_DK = 45   # ders saati dışında (örn. öğleden sonra okulu) açılırsa kaç dakika açık kalır
DERS_SONU_PAYI_DK = 5     # ders bitiminden kaç dakika sonra kilitlenir


# ---------------------------------------------------------------- yardımcılar
def json_oku(yol, varsayilan):
    try:
        with open(yol, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return varsayilan


def json_yaz(yol, veri, gizli=False):
    os.makedirs(DIZIN, exist_ok=True)
    gecici = yol + '.tmp'
    with open(gecici, 'w', encoding='utf-8') as f:
        json.dump(veri, f, ensure_ascii=False)
    if gizli:
        try:
            os.chmod(gecici, 0o600)
        except OSError:
            pass
    os.replace(gecici, yol)


def kod_hesapla(gizli_hex, tahta_id, nonce):
    """Sunucu ve öğretmen uygulamasıyla aynı formül (HMAC-SHA256, 6 hane)."""
    h = hmac.new(bytes.fromhex(gizli_hex), f'{tahta_id}:{nonce}'.encode(), hashlib.sha256).digest()
    o = h[31] & 15
    n = (((h[o] & 0x7F) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000
    return f'{n:06d}'


def dakika(s):
    h, m = str(s).split(':')
    return int(h) * 60 + int(m)


def simdi_ms():
    return int(time.time() * 1000)


class SunucuHatasi(Exception):
    def __init__(self, kod, mesaj):
        super().__init__(mesaj)
        self.kod = kod


def istek(sunucu, yol, veri=None, token=None, zaman_asimi=20):
    basliklar = {'Content-Type': 'application/json', 'User-Agent': f'TahtaAnahtari/{SURUM}'}
    if token:
        basliklar['Authorization'] = 'Bearer ' + token
    govde = json.dumps(veri).encode() if veri is not None else None
    r = urllib.request.Request(sunucu.rstrip('/') + yol, data=govde, headers=basliklar,
                               method='POST' if govde is not None else 'GET')
    try:
        with urllib.request.urlopen(r, timeout=zaman_asimi) as yanit:
            return json.loads(yanit.read().decode('utf-8') or '{}')
    except urllib.error.HTTPError as e:
        try:
            mesaj = json.loads(e.read().decode('utf-8')).get('hata', str(e))
        except ValueError:
            mesaj = str(e)
        raise SunucuHatasi(e.code, mesaj) from None


def ham_gonder(sunucu, yol, veri, token, tur='image/png', zaman_asimi=60):
    r = urllib.request.Request(sunucu.rstrip('/') + yol, data=veri, method='POST', headers={
        'Content-Type': tur, 'User-Agent': f'TahtaAnahtari/{SURUM}', 'Authorization': 'Bearer ' + token})
    try:
        with urllib.request.urlopen(r, timeout=zaman_asimi) as yanit:
            return json.loads(yanit.read().decode('utf-8') or '{}')
    except urllib.error.HTTPError as e:
        raise SunucuHatasi(e.code, e.read().decode('utf-8', 'replace')[:200]) from None


# ---------------------------------------------------------------- ekran görüntüsü
def png_yaz(g, y, satirlar, seviye=6):
    """RGB satırlarından PNG dosyası üretir (yalnızca standart kitaplık)."""
    def parca(tur, veri):
        return len(veri).to_bytes(4, 'big') + tur + veri + (zlib.crc32(tur + veri) & 0xffffffff).to_bytes(4, 'big')
    ham = b''.join(b'\x00' + bytes(r) for r in satirlar)
    ihdr = g.to_bytes(4, 'big') + y.to_bytes(4, 'big') + bytes([8, 2, 0, 0, 0])
    return b'\x89PNG\r\n\x1a\n' + parca(b'IHDR', ihdr) + parca(b'IDAT', zlib.compress(ham, seviye)) + parca(b'IEND', b'')


ONIZLEME_EN = 640             # önizleme görüntüsünün en büyük genişliği (piksel)
ONIZLEME_ARA = 3.0            # iki önizleme karesi arasındaki en kısa süre (sn)
ONIZLEME_HIZ = 40_000         # ortalama en çok bayt/sn; büyük kareler daha seyrek gönderilir
RENK_AZALT = bytes(b & 0xf0 for b in range(256))


def xlib_yakala(en=None, seviye=6):
    """X11 kök penceresinin görüntüsünü ctypes ile alır (ek program gerektirmez).
    en verilirse görüntü en çok o genişliğe küçültülür ve renkleri azaltılır (önizleme için)."""
    import ctypes
    import ctypes.util
    x = ctypes.cdll.LoadLibrary(ctypes.util.find_library('X11') or 'libX11.so.6')

    class XImage(ctypes.Structure):
        _fields_ = [('width', ctypes.c_int), ('height', ctypes.c_int), ('xoffset', ctypes.c_int), ('format', ctypes.c_int),
                    ('data', ctypes.c_void_p), ('byte_order', ctypes.c_int), ('bitmap_unit', ctypes.c_int),
                    ('bitmap_bit_order', ctypes.c_int), ('bitmap_pad', ctypes.c_int), ('depth', ctypes.c_int),
                    ('bytes_per_line', ctypes.c_int), ('bits_per_pixel', ctypes.c_int),
                    ('red_mask', ctypes.c_ulong), ('green_mask', ctypes.c_ulong), ('blue_mask', ctypes.c_ulong)]
    x.XOpenDisplay.restype = ctypes.c_void_p
    x.XOpenDisplay.argtypes = [ctypes.c_char_p]
    x.XDefaultScreen.argtypes = [ctypes.c_void_p]
    x.XDisplayWidth.argtypes = x.XDisplayHeight.argtypes = [ctypes.c_void_p, ctypes.c_int]
    x.XDefaultRootWindow.restype = ctypes.c_ulong
    x.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
    x.XGetImage.restype = ctypes.POINTER(XImage)
    x.XGetImage.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_int, ctypes.c_uint, ctypes.c_uint, ctypes.c_ulong, ctypes.c_int]
    x.XFree.argtypes = [ctypes.c_void_p]
    x.XCloseDisplay.argtypes = [ctypes.c_void_p]
    d = x.XOpenDisplay(None)
    if not d:
        raise OSError('X ekranına bağlanılamadı')
    try:
        ekran = x.XDefaultScreen(d)
        g, y = x.XDisplayWidth(d, ekran), x.XDisplayHeight(d, ekran)
        im = x.XGetImage(d, x.XDefaultRootWindow(d), 0, 0, g, y, ctypes.c_ulong(-1).value, 2)  # ZPixmap
        if not im:
            raise OSError('XGetImage başarısız')
        try:
            i = im.contents
            if i.bits_per_pixel != 32:
                raise OSError(f'desteklenmeyen renk derinliği: {i.bits_per_pixel}')
            ham = ctypes.string_at(i.data, i.bytes_per_line * y)
            bgr = i.red_mask == 0xff0000
            satirlar = []
            adim = max(1, -(-g // en)) if en else 1
            g2, a4 = len(range(0, g, adim)), 4 * adim
            for s in range(0, y, adim):
                r = ham[s * i.bytes_per_line: s * i.bytes_per_line + g * 4]
                out = bytearray(g2 * 3)
                out[0::3], out[1::3], out[2::3] = (r[2::a4], r[1::a4], r[0::a4]) if bgr else (r[0::a4], r[1::a4], r[2::a4])
                satirlar.append(out.translate(RENK_AZALT) if en else out)
        finally:
            x.XFree(im.contents.data)
            x.XFree(im)
        return png_yaz(g2, len(satirlar), satirlar, seviye)
    finally:
        x.XCloseDisplay(d)


def ekran_yakala(onizleme=False):
    """Ekranın PNG görüntüsünü döndürür. Önce X11 (ctypes), olmazsa kurulu ekran görüntüsü programları."""
    hatalar = []
    deneme = os.environ.get('TAHTA_TEST_EKRAN')  # yalnızca geliştirme/deneme için hazır görüntü
    if deneme:
        with open(deneme, 'rb') as f:
            return f.read()
    if os.environ.get('XDG_SESSION_TYPE') != 'wayland':
        try:
            if onizleme:
                return xlib_yakala(en=ONIZLEME_EN)
            return xlib_yakala()
        except Exception as e:  # noqa: BLE001
            hatalar.append(f'xlib: {e}')
    dosya = os.path.join(DIZIN, 'ekran.png')
    for komut in (['gnome-screenshot', '-f', dosya], ['xfce4-screenshooter', '-f', '-s', dosya], ['spectacle', '-b', '-n', '-f', '-o', dosya],
                  ['scrot', '-o', dosya], ['maim', dosya], ['import', '-window', 'root', dosya], ['grim', dosya]):
        if not shutil.which(komut[0]):
            continue
        try:
            if os.path.exists(dosya):
                os.remove(dosya)
            subprocess.run(komut, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15)
            if os.path.exists(dosya) and os.path.getsize(dosya) > 100:
                with open(dosya, 'rb') as f:
                    return f.read()
        except (OSError, subprocess.TimeoutExpired) as e:
            hatalar.append(f'{komut[0]}: {e}')
    raise OSError('; '.join(hatalar) or 'ekran görüntüsü programı bulunamadı')


# ---------------------------------------------------------------- kurulum
def kur(sunucu, kod):
    try:
        r = istek(sunucu, '/api/tahta/kur', {'kod': kod, 'surum': SURUM})
    except SunucuHatasi as e:
        print('Kurulum başarısız:', e)
        return 1
    except OSError as e:
        print('Sunucuya ulaşılamadı:', e)
        return 1
    json_yaz(AYAR_DOSYASI, {'sunucu': sunucu.rstrip('/'), 'token': r['token'], 'tahta': r['tahta']}, gizli=True)
    for f in (VERI_DOSYASI, OLAY_DOSYASI):
        if os.path.exists(f):
            os.remove(f)
    print(f"Bu bilgisayar '{r['tahta']['ad']}' tahtası olarak kaydedildi.")
    return 0


# ---------------------------------------------------------------- ağ tarafı
class Ag:
    """Sunucuyla konuşan iki iş parçacığı: komut dinleyici (uzun yoklama) ve olay gönderici."""

    def __init__(self, ajan):
        self.ajan = ajan
        self.ayar = ajan.ayar
        self.bagli = False
        self.kayit_gecersiz = False
        self.senkron_gerekli = True
        self.son_senkron = 0
        self.gonder = threading.Event()
        self.kilit = threading.Lock()
        self.olaylar = json_oku(OLAY_DOSYASI, [])

    def baslat(self):
        threading.Thread(target=self._dinle, daemon=True).start()
        threading.Thread(target=self._gonderici, daemon=True).start()

    def _istek(self, yol, veri=None, zaman_asimi=20):
        return istek(self.ayar['sunucu'], yol, veri, self.ayar['token'], zaman_asimi)

    def durum_paketi(self):
        a = self.ajan
        return {'durum': a.durum, 'kilit_zamani': a.kilit_zamani, 'surum': SURUM, 'acan_id': a.acan_id if a.durum == 'acik' else None,
                'veri_surumu': a.veri.get('veri_surumu'), 'islenen': list(a.islenen)}

    def olay_ekle(self, olay, yontem='', ogretmen_id=None, ayrinti=''):
        with self.kilit:
            self.olaylar.append({'zaman': simdi_ms(), 'olay': olay, 'yontem': yontem,
                                 'ogretmen_id': ogretmen_id, 'ayrinti': ayrinti})
            self.olaylar = self.olaylar[-500:]
            json_yaz(OLAY_DOSYASI, self.olaylar)
        self.gonder.set()

    def _dinle(self):
        bekle = 2
        while True:
            try:
                if self.senkron_gerekli or time.time() - self.son_senkron > 900:
                    self._senkronla()
                c = self._istek('/api/tahta/bekle', self.durum_paketi(), zaman_asimi=45)
                if not self.bagli:
                    self.gonder.set()  # bağlantı geri geldi: biriken olayları gönder
                self.bagli, self.kayit_gecersiz, bekle = True, False, 2
                for k in c.get('komutlar', []):
                    if k.get('komut') in ('kumanda', 'onizleme'):
                        self.ajan.hizli_komut(k)  # arayüz döngüsünü beklemeden, hemen
                    else:
                        self.ajan.gelen.put(k)
                if c.get('senkron'):
                    self.senkron_gerekli = True
            except SunucuHatasi as e:
                self.bagli = False
                if e.kod == 401:
                    self.kayit_gecersiz = True
                    bekle = 60
                time.sleep(bekle)
                bekle = min(bekle * 2, 60)
            except Exception:  # ağ yok, zaman aşımı, DNS...
                self.bagli = False
                time.sleep(bekle)
                bekle = min(bekle * 2, 30)

    def _senkronla(self):
        v = self._istek('/api/tahta/senkron')
        json_yaz(VERI_DOSYASI, v, gizli=True)
        self.ajan.veri = v
        self.ajan.veri_degisti = True
        self.son_senkron = time.time()
        self.senkron_gerekli = False
        self._guncelleme_kontrol(v.get('ajan_surumu'))

    def _guncelleme_kontrol(self, yeni):
        paket = os.path.abspath(sys.argv[0])
        if not yeni or yeni == SURUM or not paket.endswith('.pyz'):
            return
        son = json_oku(GUNCELLEME_DOSYASI, {})
        if son.get('surum') == yeni and time.time() - son.get('zaman', 0) < 6 * 3600:
            return  # aynı sürümü kısa süre önce denedik
        json_yaz(GUNCELLEME_DOSYASI, {'surum': yeni, 'zaman': time.time()})
        hedef = os.path.join(os.path.dirname(paket), 'guncel.pyz')
        try:
            r = urllib.request.Request(self.ayar['sunucu'] + '/ajan/tahta-anahtari.pyz',
                                       headers={'User-Agent': f'TahtaAnahtari/{SURUM}'})
            with urllib.request.urlopen(r, timeout=60) as yanit, open(hedef + '.tmp', 'wb') as f:
                f.write(yanit.read())
            with zipfile.ZipFile(hedef + '.tmp') as z:
                if '__main__.py' not in z.namelist():
                    raise ValueError('paket bozuk')
            os.replace(hedef + '.tmp', hedef)
            self.ajan.guncelleme_hazir = True
        except Exception:
            try:
                os.remove(hedef + '.tmp')
            except OSError:
                pass

    def _gonderici(self):
        while True:
            self.gonder.wait(30)
            self.gonder.clear()
            with self.kilit:
                gidecek = list(self.olaylar)
            try:
                paket = self.durum_paketi()
                paket['olaylar'] = gidecek
                self._istek('/api/tahta/olay', paket)
                with self.kilit:
                    self.olaylar = self.olaylar[len(gidecek):]
                    json_yaz(OLAY_DOSYASI, self.olaylar)
            except Exception:
                time.sleep(5)
                if gidecek:
                    self.gonder.set()


# ---------------------------------------------------------------- arayüz
# ---------------------------------------------------------------- uzaktan gösterim ve güç
FIREFOX_AYAR = '''user_pref("media.autoplay.default", 0);
user_pref("media.autoplay.blocking_policy", 0);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.aboutwelcome.enabled", false);
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true);
user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);
user_pref("browser.sessionstore.resume_from_crash", false);
user_pref("browser.tabs.warnOnClose", false);
'''


def tarayici_ac(url, tam_ekran=True):
    """Bağlantıyı ayrı profilli yeni bir tarayıcı sürecinde açar; süreci döndürür."""
    os.makedirs(TARAYICI_DIZIN, exist_ok=True)
    ortak = dict(stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    for ad in ('chromium', 'chromium-browser', 'google-chrome-stable', 'google-chrome'):
        exe = shutil.which(ad)
        if exe:
            komut = [exe, f'--user-data-dir={os.path.join(TARAYICI_DIZIN, "chromium")}', '--no-first-run',
                     '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required',
                     '--disable-session-crashed-bubble', '--password-store=basic']
            komut += ['--start-fullscreen'] if tam_ekran else ['--start-maximized']
            return subprocess.Popen(komut + ['--new-window', url], **ortak)
    for ad in ('firefox-esr', 'firefox'):
        exe = shutil.which(ad)
        if exe:
            profil = os.path.join(TARAYICI_DIZIN, 'firefox')
            os.makedirs(profil, exist_ok=True)
            with open(os.path.join(profil, 'user.js'), 'w', encoding='utf-8') as f:
                f.write(FIREFOX_AYAR)
            komut = [exe, '--profile', profil, '--no-remote'] + (['--kiosk'] if tam_ekran else [])
            return subprocess.Popen(komut + [url], **ortak)
    return subprocess.Popen(['xdg-open', url], **ortak)  # bilinen tarayıcı yoksa varsayılanla


def sureci_kapat(p):
    if not p or p.poll() is not None:
        return
    try:
        os.killpg(p.pid, signal.SIGTERM)
    except (ProcessLookupError, PermissionError, AttributeError, OSError):
        try:
            p.terminate()
        except OSError:
            pass


def guc_komutu(ne):
    """Bilgisayarı kapatır ya da yeniden başlatır. Pardus'ta oturum açık kullanıcıya logind izin verir."""
    eylem = 'poweroff' if ne == 'kapat' else 'reboot'
    yontem = 'PowerOff' if ne == 'kapat' else 'Reboot'
    for komut in (['systemctl', eylem], ['loginctl', eylem], ['sudo', '-n', 'systemctl', eylem],
                  ['dbus-send', '--system', '--print-reply', '--dest=org.freedesktop.login1', '/org/freedesktop/login1',
                   f'org.freedesktop.login1.Manager.{yontem}', 'boolean:false']):
        try:
            if subprocess.run(komut, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20).returncode == 0:
                return True
        except (OSError, subprocess.TimeoutExpired):
            pass
    return False


# ---------------------------------------------------------------- kumanda: tuş, tıklama, ses
KUMANDA_TUSLARI = {'sonraki': 'Next', 'onceki': 'Prior', 'bas': 'Home', 'son': 'End', 'siyah': 'b'}


class Girdi:
    """Tahtaya klavye ve fare olayı gönderir: önce XTest (ctypes, ek program gerekmez), olmazsa xdotool."""

    def __init__(self):
        self.kilit = threading.Lock()
        self.x = self.xt = self.d = None

    def _ac(self):
        if self.d:
            return True
        if os.environ.get('XDG_SESSION_TYPE') == 'wayland':
            return False
        try:
            import ctypes
            import ctypes.util
            x = ctypes.cdll.LoadLibrary(ctypes.util.find_library('X11') or 'libX11.so.6')
            xt = ctypes.cdll.LoadLibrary(ctypes.util.find_library('Xtst') or 'libXtst.so.6')
            x.XOpenDisplay.restype = ctypes.c_void_p
            x.XOpenDisplay.argtypes = [ctypes.c_char_p]
            x.XStringToKeysym.restype = ctypes.c_ulong
            x.XStringToKeysym.argtypes = [ctypes.c_char_p]
            x.XKeysymToKeycode.restype = ctypes.c_ubyte
            x.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
            x.XFlush.argtypes = [ctypes.c_void_p]
            x.XDefaultScreen.argtypes = [ctypes.c_void_p]
            x.XDisplayWidth.argtypes = x.XDisplayHeight.argtypes = [ctypes.c_void_p, ctypes.c_int]
            xt.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
            xt.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]
            xt.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
            d = x.XOpenDisplay(None)
            if not d:
                return False
            self.x, self.xt, self.d = x, xt, d
            return True
        except OSError:
            return False

    def tus(self, ad):
        with self.kilit:
            if self._ac():
                kod = self.x.XKeysymToKeycode(self.d, self.x.XStringToKeysym(ad.encode()))
                if kod:
                    self.xt.XTestFakeKeyEvent(self.d, kod, 1, 0)
                    self.xt.XTestFakeKeyEvent(self.d, kod, 0, 0)
                    self.x.XFlush(self.d)
                    return True
        return self._xdotool(['key', ad])

    def tikla(self, fx, fy):
        with self.kilit:
            if self._ac():
                ekran = self.x.XDefaultScreen(self.d)
                g, y = self.x.XDisplayWidth(self.d, ekran), self.x.XDisplayHeight(self.d, ekran)
                self.xt.XTestFakeMotionEvent(self.d, -1, int(fx * (g - 1)), int(fy * (y - 1)), 0)
                self.xt.XTestFakeButtonEvent(self.d, 1, 1, 0)
                self.xt.XTestFakeButtonEvent(self.d, 1, 0, 30)
                self.x.XFlush(self.d)
                return True
        return False

    @staticmethod
    def _xdotool(arg):
        if not shutil.which('xdotool'):
            return False
        try:
            return subprocess.run(['xdotool'] + arg, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5).returncode == 0
        except (OSError, subprocess.TimeoutExpired):
            return False


def ses_ayarla(ne):
    """Ses düzeyi: PulseAudio/PipeWire (pactl), olmazsa ALSA (amixer)."""
    pactl = {'ses_art': ['set-sink-volume', '@DEFAULT_SINK@', '+10%'], 'ses_azalt': ['set-sink-volume', '@DEFAULT_SINK@', '-10%'],
             'sessiz': ['set-sink-mute', '@DEFAULT_SINK@', 'toggle']}[ne]
    amixer = {'ses_art': '10%+', 'ses_azalt': '10%-', 'sessiz': 'toggle'}[ne]
    for komut in (['pactl'] + pactl, ['amixer', '-q', '-D', 'pulse', 'sset', 'Master', amixer], ['amixer', '-q', 'sset', 'Master', amixer]):
        if not shutil.which(komut[0]):
            continue
        try:
            if subprocess.run(komut, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5).returncode == 0:
                return True
        except (OSError, subprocess.TimeoutExpired):
            pass
    return False


# ---------------------------------------------------------------- sunum
LO_AYAR = '''<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="ShowTipOfTheDay" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Setup/Office"><prop oor:name="ooSetupInstCompleted" oor:op="fuse"><value>true</value></prop></item>
</oor:items>
'''
TARAYICIDA_ACILAN = ('.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.mp4', '.webm', '.mp3')
SLAYT = ('.ppt', '.pptx', '.pps', '.ppsx', '.odp')


def sunum_ac(yol):
    """Gönderilen dosyayı açar: PDF/resim/video tarayıcıda tam ekran, slaytlar LibreOffice sunum kipinde."""
    uzanti = os.path.splitext(yol)[1].lower()
    if uzanti in TARAYICIDA_ACILAN:
        url = 'file://' + urllib.request.pathname2url(yol)
        if uzanti == '.pdf':
            url += '#view=Fit&zoom=page-fit'
        return tarayici_ac(url, True)
    ortak = dict(stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    lo = shutil.which('libreoffice') or shutil.which('soffice')
    if lo:
        # ayrı profil: öğretmenin açık LibreOffice'ine karışmaz, kilitlenince yalnızca bu pencere kapanır
        profil = os.path.join(DIZIN, 'libreoffice')
        ayar = os.path.join(profil, 'user', 'registrymodifications.xcu')
        if not os.path.exists(ayar):
            os.makedirs(os.path.dirname(ayar), exist_ok=True)
            with open(ayar, 'w', encoding='utf-8') as f:
                f.write(LO_AYAR)
        komut = [lo, '-env:UserInstallation=file://' + urllib.request.pathname2url(profil), '--norestore', '--nologo']
        if uzanti in SLAYT:
            komut.append('--show')
        return subprocess.Popen(komut + [yol], **ortak)
    return subprocess.Popen(['xdg-open', yol], **ortak)


RENK = {
    'zemin': '#0d152e', 'kart': '#16214a', 'kart2': '#1e2b5c', 'yazi': '#ffffff', 'soluk': '#9aa6c7',
    'turuncu': '#f26b1d', 'yesil': '#22c07a', 'kirmizi': '#ff6b6b', 'cizgi': '#2a3a72',
}


class Ajan:
    def __init__(self, pencere_modu=False):
        import tkinter as tk
        import tkinter.font as tkfont
        self.tk = tk
        self.ayar = json_oku(AYAR_DOSYASI, None)
        if not self.ayar:
            print('Bu tahta henüz kurulmamış. Önce: python3 tahta-anahtari.pyz --kur SUNUCU KOD')
            sys.exit(2)
        self.veri = json_oku(VERI_DOSYASI, {})
        self.veri_degisti = True
        self.pencere_modu = pencere_modu
        self.durum = 'kilitli'
        self.kilit_zamani = None
        self.acan = ''
        self.gelen = queue.Queue()
        self.islenen = collections.deque(maxlen=10)  # son işlenen komut kimlikleri (sunucu yanıt bekler)
        self.guncelleme_hazir = False
        self.gosterim = None   # panelden gönderilen bağlantıyı gösteren tarayıcı süreci
        self.acan_id = None
        self.duyuru_pencere = None
        self.son_etkilesim = time.time()
        self.karartildi = False
        self.baslangic = time.time()
        self.usb_cikarilan = set()
        self.yakalama_bitti = False
        self.mini_mesaj_bitis = 0
        self.mini_yer = None      # öğretmenin sürüklediği konum; None ise sağ alt köşe
        self.mini_tut = None      # sürüklerken parmağın pencere içindeki yeri
        self.girdi = Girdi()
        self.onizleme_bitis = 0
        self.onizleme_calisiyor = False
        self.onizleme_uyan = threading.Event()
        self.onizleme_yenile = False
        self.girilen = ''
        self.hatali = []
        self.tus_kilidi = 0
        self.nonce, self.onceki_nonce, self.nonce_zamani = None, None, 0
        self.ag = Ag(self)

        self.kok = tk.Tk()
        self.kok.title('Tahta Anahtarı')
        self.kok.configure(bg=RENK['zemin'])
        self.kok.protocol('WM_DELETE_WINDOW', lambda: None)
        self.G, self.Y = self.kok.winfo_screenwidth(), self.kok.winfo_screenheight()
        if pencere_modu:
            self.G, self.Y = 1280, 720
            self.kok.geometry(f'{self.G}x{self.Y}+40+40')
            self.kok.bind('<Escape>', lambda e: self.kok.destroy())
        self.olcek = self.Y / 1080
        aileler = set(tkfont.families())
        self.aile = next((a for a in ('Noto Sans', 'Ubuntu', 'Cantarell', 'DejaVu Sans', 'Segoe UI', 'Arial') if a in aileler), 'TkDefaultFont')
        self._kilit_ekrani_kur()
        self._mini_pencere_kur()
        for tus in '0123456789':
            self.kok.bind(tus, lambda e, t=tus: self.tus(t))
        self.kok.bind('<BackSpace>', lambda e: self.tus('sil'))
        self.kok.bind('<Return>', lambda e: self.tus('ac'))
        for olay in ('<Motion>', '<ButtonPress>', '<KeyPress>'):
            self.kok.bind_all(olay, self._etkilesim, add='+')

    # ---- boyut ve yazı tipi
    def p(self, n):
        return max(1, int(n * self.olcek))

    def f(self, boyut, kalin=False):
        return (self.aile, -self.p(boyut), 'bold' if kalin else 'normal')

    def etiket(self, ust, metin='', boyut=22, renk='yazi', kalin=False, zemin='kart', **kw):
        return self.tk.Label(ust, text=metin, font=self.f(boyut, kalin), fg=RENK[renk], bg=RENK[zemin], **kw)

    # ---- kilit ekranı
    def _kilit_ekrani_kur(self):
        tk = self.tk
        k = self.kok
        # Sol kart: internetsiz açma
        sol = tk.Frame(k, bg=RENK['kart'], highlightthickness=0)
        sol.place(relx=0.035, rely=0.06, relwidth=0.27, relheight=0.88)
        self.etiket(sol, 'İNTERNETSİZ AÇMA', 18, 'turuncu', True).pack(pady=(self.p(26), self.p(10)))
        self.qr_boyut = min(self.p(270), int(self.G * 0.2))
        self.qr = tk.Canvas(sol, width=self.qr_boyut, height=self.qr_boyut, bg='white', highlightthickness=0)
        self.qr.pack()
        self.nonce_yazi = self.etiket(sol, '', 40, kalin=True)
        self.nonce_yazi.pack(pady=(self.p(10), 0))
        self.etiket(sol, 'Telefonda "Kod" sekmesinden karekodu okutun,\nçıkan 6 haneli kodu aşağıya yazın.', 17, 'soluk', justify='center').pack(pady=(self.p(4), self.p(12)))
        kutular = tk.Frame(sol, bg=RENK['kart'])
        kutular.pack()
        self.kod_kutulari = []
        for _ in range(6):
            l = tk.Label(kutular, text='', width=2, font=self.f(34, True), fg=RENK['yazi'], bg=RENK['kart2'])
            l.pack(side='left', padx=self.p(4), ipady=self.p(4))
            self.kod_kutulari.append(l)
        self.kod_mesaj = self.etiket(sol, '', 17, 'soluk')
        self.kod_mesaj.pack(pady=self.p(6))
        tus_takimi = tk.Frame(sol, bg=RENK['kart'])
        tus_takimi.pack(fill='both', expand=True, padx=self.p(26), pady=(0, self.p(22)))
        for i, t in enumerate(['1', '2', '3', '4', '5', '6', '7', '8', '9', 'sil', '0', 'ac']):
            yazi = {'sil': 'Sil', 'ac': 'Aç'}.get(t, t)
            zemin = RENK['turuncu'] if t == 'ac' else RENK['kart2']
            b = tk.Button(tus_takimi, text=yazi, font=self.f(26, True), fg=RENK['yazi'], bg=zemin, activebackground=RENK['cizgi'],
                          activeforeground=RENK['yazi'], relief='flat', bd=0, highlightthickness=0, command=lambda t=t: self.tus(t))
            b.grid(row=i // 3, column=i % 3, sticky='nsew', padx=self.p(4), pady=self.p(4))
        for i in range(3):
            tus_takimi.columnconfigure(i, weight=1)
        for i in range(4):
            tus_takimi.rowconfigure(i, weight=1)

        # Orta: saat ve ders halkası
        self.halka_boyut = min(self.p(520), int(self.G * 0.3))
        self.halka = tk.Canvas(k, width=self.halka_boyut, height=self.halka_boyut, bg=RENK['zemin'], highlightthickness=0)
        self.halka.place(relx=0.5, rely=0.42, anchor='center')
        self.ders_yazi = self.etiket(k, '', 24, 'soluk', zemin='zemin')
        self.ders_yazi.place(relx=0.5, rely=0.42 + (self.halka_boyut / 2 + self.p(40)) / self.Y, anchor='center')
        self.baglanti_yazi = self.etiket(k, '', 17, 'soluk', zemin='zemin')
        self.baglanti_yazi.place(relx=0.5, rely=0.955, anchor='center')

        # Sağ kart: tahta ve günün dersleri
        sag = tk.Frame(k, bg=RENK['kart'])
        sag.place(relx=0.695, rely=0.06, relwidth=0.27, relheight=0.88)
        ic = tk.Frame(sag, bg=RENK['kart'])
        ic.pack(fill='both', expand=True, padx=self.p(30), pady=self.p(28))
        self.okul_yazi = self.etiket(ic, '', 18, 'soluk', anchor='w')
        self.okul_yazi.pack(fill='x')
        self.tahta_yazi = self.etiket(ic, '', 64, kalin=True, anchor='w')
        self.tahta_yazi.pack(fill='x')
        self.etiket(ic, 'Tahta kilitli', 30, 'turuncu', True, anchor='w').pack(fill='x', pady=(self.p(6), 0))
        self.etiket(ic, 'Açmak için Tahta Anahtarı uygulamasını\nkullanın.', 18, 'soluk', anchor='w', justify='left').pack(fill='x', pady=(self.p(4), self.p(24)))
        self.etiket(ic, 'BUGÜNKÜ DERSLER', 16, 'soluk', True, anchor='w').pack(fill='x', pady=(0, self.p(8)))
        self.ders_listesi = tk.Frame(ic, bg=RENK['kart'])
        self.ders_listesi.pack(fill='both', expand=True)

    def _mini_pencere_kur(self):
        tk = self.tk
        m = self.mini = tk.Toplevel(self.kok)
        m.withdraw()
        m.overrideredirect(True)
        m.attributes('-topmost', True)
        m.configure(bg=RENK['kart'])
        ic = tk.Frame(m, bg=RENK['kart'], padx=self.p(14), pady=self.p(10), cursor='fleur')
        ic.pack()
        # tutamak: pencere buradan, yazıdan ya da kenar boşluğundan sürüklenir (düğmeler sürüklemez)
        tg, ty = self.p(26), self.p(40)
        tutamak = tk.Canvas(ic, width=tg, height=ty, bg=RENK['kart'], highlightthickness=0, cursor='fleur')
        nk = max(2, self.p(3))
        for sx in (0.3, 0.7):
            for sy in (0.2, 0.5, 0.8):
                tutamak.create_oval(tg * sx - nk, ty * sy - nk, tg * sx + nk, ty * sy + nk, fill=RENK['soluk'], outline='')
        tutamak.pack(side='left', padx=(0, self.p(10)))
        self.mini_yazi = tk.Label(ic, text='', font=self.f(17, True), fg=RENK['yazi'], bg=RENK['kart'])
        self.mini_yazi.pack(side='left', padx=(0, self.p(12)))
        for w in (ic, tutamak, self.mini_yazi):
            w.bind('<ButtonPress-1>', self._mini_tut)
            w.bind('<B1-Motion>', self._mini_surukle)
            w.bind('<ButtonRelease-1>', self._mini_birak)
        tk.Button(ic, text='Kilitle', cursor='arrow', font=self.f(17, True), fg=RENK['yazi'], bg=RENK['turuncu'], activebackground=RENK['turuncu'],
                  relief='flat', bd=0, padx=self.p(16), pady=self.p(6), command=lambda: self.kilitle('tahtadaki düğme')).pack(side='right')
        tk.Button(ic, text='Ekranı kaydet', cursor='arrow', font=self.f(17, True), fg=RENK['yazi'], bg=RENK['kart2'], activebackground=RENK['cizgi'],
                  relief='flat', bd=0, padx=self.p(16), pady=self.p(6),
                  command=lambda: self.ekran_kaydet(self.acan_id, None)).pack(side='right', padx=(0, self.p(10)))
        self.gosterim_dugme = tk.Button(ic, text='Gösterimi kapat', cursor='arrow', font=self.f(17, True), fg=RENK['yazi'], bg=RENK['kart2'],
                                        activebackground=RENK['cizgi'], relief='flat', bd=0, padx=self.p(16), pady=self.p(6),
                                        command=self.gosterimi_kapat)

    def _mini_tut(self, e):
        self.mini_tut = (e.x_root - self.mini.winfo_x(), e.y_root - self.mini.winfo_y())

    def _mini_surukle(self, e):
        if self.mini_tut:
            self.mini_yer = (e.x_root - self.mini_tut[0], e.y_root - self.mini_tut[1])
            self._mini_konumla()

    def _mini_birak(self, e):
        self.mini_tut = None

    def _mini_konumla(self):
        self.mini.update_idletasks()
        g, y = self.mini.winfo_reqwidth(), self.mini.winfo_reqheight()
        if self.mini_yer:  # sürüklenen yerde kalır, ama düğmeler hiçbir zaman ekran dışına çıkmaz
            x0 = max(0, min(self.mini_yer[0], self.mini.winfo_screenwidth() - g))
            y0 = max(0, min(self.mini_yer[1], self.mini.winfo_screenheight() - y))
        elif self.pencere_modu:
            x0, y0 = self.kok.winfo_rootx() + self.G - g - 20, self.kok.winfo_rooty() + self.Y - y - 20
        else:
            x0, y0 = self.G - g - self.p(24), self.Y - y - self.p(70)
        self.mini.geometry(f'+{x0}+{y0}')

    # ---- çizimler
    def _qr_ciz(self):
        import segno
        tahta = self.ayar['tahta']['id']
        q = segno.make(f"{self.ayar['sunucu']}/k#t={tahta}&n={self.nonce}", error='m', micro=False)
        matris = q.matrix
        n = len(matris) + 4
        h = self.qr_boyut / n
        self.qr.delete('all')
        for y, satir in enumerate(matris):
            for x, dolu in enumerate(satir):
                if dolu:
                    x0, y0 = (x + 2) * h, (y + 2) * h
                    self.qr.create_rectangle(x0, y0, x0 + h + 0.6, y0 + h + 0.6, fill='#0d152e', width=0)
        self.nonce_yazi.config(text=f'{self.nonce[:3]} {self.nonce[3:]}')

    def _bugun(self):
        zil = {z['ders_no']: z for z in self.veri.get('zil', [])}
        gun = dt.date.today().isoweekday()
        dersler = []
        bugun = dt.date.today().isoformat()
        degisen = {d['ders_no']: d['ogretmen_ad'] for d in self.veri.get('degisiklik', []) if d.get('tarih') == bugun}
        for d in self.veri.get('program', []):
            if d['gun'] == gun and d['ders_no'] in zil:
                ek = {'ogretmen_ad': degisen[d['ders_no']]} if d['ders_no'] in degisen else {}
                dersler.append({**d, **ek, 'bas': zil[d['ders_no']]['bas'], 'bit': zil[d['ders_no']]['bit']})
        return sorted(dersler, key=lambda d: d['ders_no'])

    def _veriyi_ciz(self):
        tk = self.tk
        t = self.veri.get('tahta') or self.ayar.get('tahta', {})
        self.tahta_yazi.config(text=t.get('ad', ''))
        self.okul_yazi.config(text=self.veri.get('okul', ''))
        for c in self.ders_listesi.winfo_children():
            c.destroy()
        dk = self._dk()
        dersler = self._bugun()
        if not dersler:
            self.etiket(self.ders_listesi, 'Bugün bu sınıfta ders yok.' if self.veri else 'Program henüz alınmadı.', 18, 'soluk', anchor='w').pack(fill='x')
        for d in dersler[:9]:
            su = dakika(d['bas']) <= dk < dakika(d['bit'])
            gecti = dk >= dakika(d['bit'])
            zemin = 'kart2' if su else 'kart'
            satir = tk.Frame(self.ders_listesi, bg=RENK[zemin])
            satir.pack(fill='x', pady=self.p(2))
            renk = 'turuncu' if su else ('soluk' if gecti else 'yazi')
            self.etiket(satir, d['bas'], 18, renk, su, zemin=zemin, width=6, anchor='w').pack(side='left', padx=(self.p(10), 0), pady=self.p(7))
            ogretmen = ' '.join(d.get('ogretmen_ad', '').split()[:1]).title()
            self.etiket(satir, f"{d['ders']}", 18, renk, su, zemin=zemin, anchor='w').pack(side='left')
            self.etiket(satir, ogretmen, 15, 'soluk', zemin=zemin, anchor='e').pack(side='right', padx=self.p(10))
        self.son_cizim_dk = dk

    def _dk(self):
        n = dt.datetime.now()
        return n.hour * 60 + n.minute

    def _halka_ciz(self):
        c, b = self.halka, self.halka_boyut
        c.delete('all')
        n = dt.datetime.now()
        dk = n.hour * 60 + n.minute + n.second / 60
        pay = self.p(16)
        c.create_oval(pay, pay, b - pay, b - pay, outline=RENK['cizgi'], width=self.p(10))
        yazi = 'Bugün ders yok'
        zil = self.veri.get('zil', [])
        for z in zil:
            bas, bit = dakika(z['bas']), dakika(z['bit'])
            if bas <= dk < bit:
                oran = (dk - bas) / (bit - bas)
                c.create_arc(pay, pay, b - pay, b - pay, start=90, extent=-359.9 * oran, style='arc', outline=RENK['turuncu'], width=self.p(10))
                yazi = f"{z['ders_no']}. ders · {z['bas']} – {z['bit']}"
                break
        else:
            sonraki = next((z for z in zil if dakika(z['bas']) > dk), None)
            if sonraki and zil and dk >= dakika(zil[0]['bas']) - 60:
                yazi = f"Teneffüs · {sonraki['ders_no']}. ders {sonraki['bas']}'da"
            elif zil:
                yazi = 'Ders saati dışında'
        c.create_text(b / 2, b / 2 - self.p(16), text=n.strftime('%H:%M'), fill=RENK['yazi'], font=self.f(120, True))
        c.create_text(b / 2, b / 2 + self.p(70), text=f'{n.day} {AYLAR[n.month - 1]} {GUNLER[n.weekday()]}', fill=RENK['soluk'], font=self.f(24))
        self.ders_yazi.config(text=yazi)

    def _baglanti_ciz(self):
        if self.ag.kayit_gecersiz:
            self.baglanti_yazi.config(text='Tahta kaydı geçersiz. Yönetim panelinden yeniden kurulum yapın.  ·  İnternetsiz kod çalışır.', fg=RENK['kirmizi'])
        elif self.ag.bagli:
            self.baglanti_yazi.config(text=f'●  Sunucuya bağlı  ·  sürüm {SURUM}', fg=RENK['yesil'])
        else:
            self.baglanti_yazi.config(text='○  Sunucuya ulaşılamıyor  ·  internetsiz kodla açabilirsiniz', fg=RENK['soluk'])

    def _kod_kutularini_ciz(self):
        for i, l in enumerate(self.kod_kutulari):
            l.config(text=self.girilen[i] if i < len(self.girilen) else '')

    # ---- kilit / aç
    def _ust_tut(self):
        if self.pencere_modu:
            return
        self.kok.attributes('-fullscreen', True)
        self.kok.attributes('-topmost', True)
        self.kok.lift()
        self.kok.focus_force()
        try:
            self.kok.grab_set_global()
        except self.tk.TclError:
            pass  # başka bir pencere tutuyor; bir sonraki turda yeniden denenir

    def _kilit_suresi(self):
        """Şu anki ya da 15 dk içinde başlayacak dersin bitişi + pay; ders yoksa 30 dk."""
        dk = self._dk()
        hedef = dk + VARSAYILAN_ACIK_DK
        for z in self.veri.get('zil', []):
            if dakika(z['bas']) - 15 <= dk < dakika(z['bit']):
                hedef = dakika(z['bit']) + DERS_SONU_PAYI_DK
                break
        hedef = max(hedef, dk + 10)
        gece = dt.datetime.combine(dt.date.today(), dt.time())
        return int((gece + dt.timedelta(minutes=hedef)).timestamp() * 1000)

    def ac(self, yontem, ogretmen='', ogretmen_id=None, yerel=True):
        ilk = self.durum != 'acik'
        self.durum = 'acik'
        self.kilit_zamani = self._kilit_suresi()
        self.acan = ogretmen
        self.acan_id = ogretmen_id
        if yerel:
            self.ag.olay_ekle('açıldı', yontem, ogretmen_id)
        if ilk:
            try:
                self.kok.grab_release()
            except self.tk.TclError:
                pass
            self.kok.withdraw()
            self.mini.deiconify()
            self._mini_konumla()
        self._yeni_nonce()
        self.girilen = ''
        self._kod_kutularini_ciz()

    def kilitle(self, yontem='', yerel=True):
        self.gosterimi_kapat()
        self.onizleme_bitis = 0
        if self.durum == 'kilitli':
            return
        self.durum = 'kilitli'
        self.kilit_zamani = None
        self.acan = ''
        if yerel:
            self.ag.olay_ekle('kilitlendi', yontem)
        self.mini.withdraw()
        self.kok.deiconify()
        self._yeni_nonce()
        self._ust_tut()

    def _yeni_nonce(self):
        self.onceki_nonce = self.nonce
        self.nonce = f'{secrets.randbelow(1_000_000):06d}'
        self.nonce_zamani = time.time()
        self._qr_ciz()

    # ---- tuş takımı
    def tus(self, t):
        if self.durum != 'kilitli':
            return
        if time.time() < self.tus_kilidi:
            return
        if t == 'sil':
            self.girilen = self.girilen[:-1]
        elif t == 'ac':
            if len(self.girilen) == 6:
                self._kod_dene()
            return
        elif len(self.girilen) < 6:
            self.girilen += t
        self._kod_kutularini_ciz()
        self.kod_mesaj.config(text='', fg=RENK['soluk'])
        if len(self.girilen) == 6:
            self.kok.after(150, self._kod_dene)

    def _kod_dene(self):
        if len(self.girilen) != 6:
            return
        kod, tahta = self.girilen, self.ayar['tahta']['id']
        bulunan, saat_disi = None, None
        dk = self._dk()
        for nonce in filter(None, (self.nonce, self.onceki_nonce)):
            for o in self.veri.get('ogretmenler', []):
                if hmac.compare_digest(kod_hesapla(o['gizli'], tahta, nonce), kod):
                    bas, bit = o.get('saat_bas'), o.get('saat_bit')
                    if bas and bit and not (dakika(bas) <= dk < dakika(bit)):
                        saat_disi = f'{bas}–{bit}'  # ortak hesap izinli saat dışında
                        continue
                    bulunan = (o['ad'], o['id'])
            acil = self.veri.get('acil_gizli')
            if not bulunan and acil and hmac.compare_digest(kod_hesapla(acil, tahta, nonce), kod):
                bulunan = ('Yönetici', None)
            if bulunan:
                break
        self.girilen = ''
        self._kod_kutularini_ciz()
        if bulunan:
            self.hatali.clear()
            self.ac('internetsiz kod', bulunan[0], bulunan[1])
            return
        if saat_disi:
            self.kod_mesaj.config(text=f'Bu hesap yalnızca {saat_disi} arasında açabilir.', fg=RENK['kirmizi'])
            self.ag.olay_ekle('saat dışı deneme', 'internetsiz kod')
            return
        t = time.time()
        self.hatali = [x for x in self.hatali if x > t - 120] + [t]
        if len(self.hatali) >= HATALI_SINIR:
            self.tus_kilidi = t + 60
            self.hatali.clear()
            self.ag.olay_ekle('çok sayıda hatalı kod', 'internetsiz kod')
            self.kod_mesaj.config(text='Çok fazla hatalı deneme. 60 sn bekleyin.', fg=RENK['kirmizi'])
        else:
            self.kod_mesaj.config(text='Kod hatalı. Karekodu yeniden okutun.', fg=RENK['kirmizi'])

    # ---- ana döngü
    def _komut_isle(self, k):
        ne = k.get('komut')
        if ne == 'ac':
            self.ac('', k.get('ogretmen', ''), k.get('ogretmen_id'), yerel=False)
        elif ne == 'kilitle':
            self.kilitle(yerel=False)
        elif ne == 'uzat' and self.durum == 'acik':
            self.kilit_zamani = max(self.kilit_zamani or 0, simdi_ms()) + int(k.get('dk') or 15) * 60_000
        elif ne == 'goster' and k.get('url'):
            dk = k.get('dk')
            self.goster(k['url'], 10 if dk is None else int(dk), k.get('tam_ekran', True))
        elif ne == 'duyuru':
            self.duyuru_goster(str(k.get('metin', '')), int(k.get('sn') or 60), bool(k.get('ses', True)))
        elif ne == 'ekran_goruntusu':
            self.ekran_kaydet(k.get('ogretmen_id'), k.get('id'))
        elif ne == 'gosterim_kapat':
            self.gosterimi_kapat()
        elif ne == 'sunum' and k.get('url') and self.durum == 'acik':
            threading.Thread(target=self._sunum_indir, args=(k,), daemon=True).start()
        elif ne == '_sunum_ac' and self.durum == 'acik':
            self.gosterimi_kapat()
            try:
                self.gosterim = sunum_ac(k['yol'])
                self.gosterim_dugme.pack(side='right', padx=(0, self.p(10)))
                self._mini_konumla()
            except OSError as e:
                self.ag.olay_ekle('sunum açılamadı', '', k.get('ogretmen_id'), str(e)[:180])
        elif ne in ('kapat', 'yeniden'):
            self.ag.olay_ekle('kapatılıyor' if ne == 'kapat' else 'yeniden başlatılıyor', 'yönetici')
            # önce sunucuya yanıt gitsin, sonra kapat
            threading.Thread(target=self._guc, args=(ne,), daemon=True).start()
        if k.get('id'):
            self.islenen.append(str(k['id']))
        self.ag.gonder.set()  # sunucu yanıtı bekliyor: yeni durumu hemen bildir

    def goster(self, url, dk, tam_ekran=True):
        """Bağlantıyı açar; tahta kilitliyse gösterim boyunca (dk) açık tutar."""
        bitis = simdi_ms() + dk * 60_000
        if dk <= 0 and self.durum != 'acik':
            self.ag.olay_ekle('gösterim açılmadı', 'tahta kilitli')
            return
        if dk <= 0:
            pass
        elif self.durum != 'acik':
            self.ac('', 'Yönetici · gösterim', yerel=False)
            self.kilit_zamani = bitis
        else:
            self.kilit_zamani = max(self.kilit_zamani or 0, bitis)
        self.gosterimi_kapat()
        try:
            self.gosterim = tarayici_ac(url, tam_ekran)
            self.gosterim_dugme.pack(side='right', padx=(0, self.p(10)))
            self._mini_konumla()
        except OSError as e:
            self.ag.olay_ekle('gösterim açılamadı', 'yönetici', None, str(e))

    # ---- sunum, kumanda, önizleme
    def _sunum_indir(self, k):
        try:
            ad = os.path.basename(str(k.get('ad') or 'sunum')).lstrip('.') or 'sunum'
            shutil.rmtree(SUNUM_DIZIN, ignore_errors=True)
            os.makedirs(SUNUM_DIZIN, exist_ok=True)
            yol = os.path.join(SUNUM_DIZIN, ad)
            r = urllib.request.Request(self.ayar['sunucu'].rstrip('/') + k['url'], headers={
                'User-Agent': f'TahtaAnahtari/{SURUM}', 'Authorization': 'Bearer ' + self.ayar['token']})
            with urllib.request.urlopen(r, timeout=120) as yanit, open(yol, 'wb') as f:
                shutil.copyfileobj(yanit, f)
            self.gelen.put({'komut': '_sunum_ac', 'yol': yol, 'ogretmen_id': k.get('ogretmen_id')})
        except Exception as e:  # noqa: BLE001
            self.ag.olay_ekle('sunum indirilemedi', '', k.get('ogretmen_id'), str(e)[:180])

    def hizli_komut(self, k):
        """Kumanda ve önizleme komutları ağ iş parçacığında hemen işlenir (tkinter'a dokunmaz)."""
        try:
            if self.durum != 'acik':
                pass
            elif k.get('komut') == 'onizleme':
                self.onizleme_bitis = time.time() + min(120, int(k.get('sn') or 40))
                if k.get('yenile'):  # sunucuda görüntü yok: ekran değişmemiş olsa da gönder
                    self.onizleme_yenile = True
                    self.onizleme_uyan.set()
                if not self.onizleme_calisiyor:
                    self.onizleme_calisiyor = True
                    threading.Thread(target=self._onizleme_dongu, daemon=True).start()
            elif k.get('tikla'):
                if not self.girdi.tikla(float(k['tikla']['x']), float(k['tikla']['y'])):
                    self.ag.olay_ekle('kumanda çalışmadı', 'dokunma', k.get('ogretmen_id'), 'XTest / xdotool bulunamadı')
            elif k.get('tus') in ('ses_art', 'ses_azalt', 'sessiz'):
                ses_ayarla(k['tus'])
            elif k.get('tus') in KUMANDA_TUSLARI:
                if not self.girdi.tus(KUMANDA_TUSLARI[k['tus']]):
                    self.ag.olay_ekle('kumanda çalışmadı', k['tus'], k.get('ogretmen_id'), 'XTest / xdotool bulunamadı')
        except Exception as e:  # noqa: BLE001
            self.ag.olay_ekle('kumanda hatası', '', None, str(e)[:180])
        if k.get('komut') == 'kumanda':
            self.onizleme_uyan.set()
        if k.get('id'):
            self.islenen.append(str(k['id']))
        self.ag.gonder.set()

    def _onizleme_bekle(self, sn):
        if self.onizleme_uyan.wait(sn):  # kumandaya basıldı: sonucu hemen göster
            time.sleep(0.7)

    def _onizleme_dongu(self):
        hata_sayisi, son = 0, None
        try:
            while time.time() < self.onizleme_bitis and self.durum == 'acik':
                bekle = ONIZLEME_ARA
                self.onizleme_uyan.clear()
                if self.onizleme_yenile:
                    self.onizleme_yenile, son = False, None
                try:
                    veri = ekran_yakala(onizleme=True)
                    if veri == son:  # ekran değişmedi: veri harcama
                        self._onizleme_bekle(bekle)
                        continue
                    r = ham_gonder(self.ayar['sunucu'], '/api/tahta/onizleme', veri, self.ayar['token'],
                                   'image/png' if veri[:4] == b'\x89PNG' else 'image/jpeg', zaman_asimi=20)
                    if r.get('devam') is False:
                        break
                    hata_sayisi, son = 0, veri
                    bekle = min(20.0, max(bekle, len(veri) / ONIZLEME_HIZ))
                except Exception as e:  # noqa: BLE001
                    hata_sayisi += 1
                    if hata_sayisi == 3:
                        self.ag.olay_ekle('önizleme alınamadı', '', None, str(e)[:180])
                    if hata_sayisi >= 5:
                        break
                self._onizleme_bekle(bekle)
        finally:
            self.onizleme_calisiyor = False

    def gosterimi_kapat(self):
        sureci_kapat(self.gosterim)
        self.gosterim = None
        if self.gosterim_dugme.winfo_ismapped():
            self.gosterim_dugme.pack_forget()
            self._mini_konumla()

    # ---- duyuru
    def duyuru_goster(self, metin, sn, ses=True):
        tk = self.tk
        self.duyuru_kapat()
        w = self.duyuru_pencere = tk.Toplevel(self.kok)
        w.overrideredirect(True)
        w.attributes('-topmost', True)
        w.configure(bg=RENK['zemin'])
        if self.pencere_modu:
            w.geometry(f'{self.G}x{self.Y}+{self.kok.winfo_rootx()}+{self.kok.winfo_rooty()}')
        else:
            w.geometry(f'{self.G}x{self.Y}+0+0')
        ic = tk.Frame(w, bg=RENK['zemin'])
        ic.place(relx=.5, rely=.5, anchor='center')
        tk.Label(ic, text='DUYURU', font=self.f(34, True), fg=RENK['zemin'], bg=RENK['turuncu'], padx=self.p(28), pady=self.p(8)).pack(pady=(0, self.p(30)))
        tk.Label(ic, text=metin, font=self.f(56, True), fg=RENK['yazi'], bg=RENK['zemin'], wraplength=int(self.G * .8), justify='center').pack()
        self.duyuru_sure = tk.Label(ic, text='', font=self.f(18), fg=RENK['soluk'], bg=RENK['zemin'])
        self.duyuru_sure.pack(pady=(self.p(30), self.p(10)))
        tk.Button(ic, text='Kapat', font=self.f(22, True), fg=RENK['yazi'], bg=RENK['kart2'], activebackground=RENK['cizgi'], relief='flat', bd=0,
                  padx=self.p(30), pady=self.p(10), command=self.duyuru_kapat).pack()
        self.duyuru_bitis = time.time() + sn
        w.lift()
        if ses:
            threading.Thread(target=self._zil_cal, daemon=True).start()

    def duyuru_kapat(self):
        if self.duyuru_pencere:
            try:
                self.duyuru_pencere.destroy()
            except self.tk.TclError:
                pass
            self.duyuru_pencere = None

    def _zil_cal(self):
        for komut in (['paplay', '/usr/share/sounds/freedesktop/stereo/complete.oga'], ['canberra-gtk-play', '-i', 'bell'],
                      ['aplay', '-q', '/usr/share/sounds/alsa/Front_Center.wav']):
            if shutil.which(komut[0]) and (len(komut) < 3 or not komut[-1].startswith('/') or os.path.exists(komut[-1])):
                try:
                    for _ in range(2):
                        subprocess.run(komut, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
                    return
                except (OSError, subprocess.TimeoutExpired):
                    pass

    # ---- ekran görüntüsü
    def ekran_kaydet(self, ogretmen_id, komut_id):
        """Mini pencereyi gizleyip ekranı yakalar ve sunucuya yükler (öğretmen telefonda PDF olarak alır)."""
        gizlendi = self.mini.winfo_ismapped()
        if gizlendi:
            self.mini.withdraw()

        def is_parcacigi():
            try:
                time.sleep(0.4)
                veri = ekran_yakala()
                yol = f'/api/tahta/goruntu?k={komut_id or ""}&ogretmen_id={ogretmen_id or ""}'
                ham_gonder(self.ayar['sunucu'], yol, veri, self.ayar['token'],
                           'image/png' if veri[:4] == b'\x89PNG' else 'image/jpeg')
                self.mini_mesaj = ('Ekran kaydedildi. Telefonda: Tahtalar > tahta > Ekran', RENK['yesil'])
            except Exception as e:  # noqa: BLE001
                self.ag.olay_ekle('ekran kaydedilemedi', '', ogretmen_id, str(e)[:180])
                self.mini_mesaj = ('Ekran kaydedilemedi', RENK['kirmizi'])
            self.yakalama_bitti = True

        threading.Thread(target=is_parcacigi, daemon=True).start()

    # ---- enerji ve güvenlik
    def _etkilesim(self, _e=None):
        self.son_etkilesim = time.time()
        self.karartildi = False

    def _ayar(self):
        return self.veri.get('ayar') or {}

    def _enerji_ve_usb(self):
        a = self._ayar()
        simdi = time.time()
        if self.durum == 'kilitli':
            dk = int(a.get('karartma_dk') or 0)
            if dk and not self.karartildi and simdi - self.son_etkilesim > dk * 60 and shutil.which('xset'):
                self.karartildi = True
                subprocess.Popen(['sh', '-c', 'xset +dpms; xset dpms force off'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if a.get('usb_engel') and self._tur % 6 == 0:
                self._usb_cikar()
        kapanis = a.get('kapanis') or ''
        if kapanis and self.durum == 'kilitli':
            hedef = dt.datetime.combine(dt.date.today(), dt.time(*map(int, kapanis.split(':'))))
            n = dt.datetime.now()
            son = json_oku(OTOKAPANIS_DOSYASI, {}).get('tarih')
            # yalnızca kapanış saatinden önce açılmış tahtalar kapanır (akşam açılan tahta hemen kapanmasın)
            if hedef <= n < hedef + dt.timedelta(hours=2) and self.baslangic < hedef.timestamp() and son != n.date().isoformat():
                json_yaz(OTOKAPANIS_DOSYASI, {'tarih': n.date().isoformat()})
                self.ag.olay_ekle('otomatik kapanış', f'her gün {kapanis}')
                threading.Thread(target=self._guc, args=('kapat',), daemon=True).start()

    def _usb_cikar(self):
        kullanici = os.environ.get('USER', '')
        try:
            with open('/proc/mounts', encoding='utf-8') as f:
                baglar = [satir.split()[:2] for satir in f]
        except OSError:
            return
        for aygit, nokta in baglar:
            nokta = nokta.replace('\\040', ' ')
            if not aygit.startswith('/dev/') or not (nokta.startswith('/media/') or nokta.startswith(f'/run/media/{kullanici}')):
                continue
            for komut in (['udisksctl', 'unmount', '-b', aygit], ['gio', 'mount', '-u', nokta], ['umount', nokta]):
                try:
                    if shutil.which(komut[0]) and subprocess.run(komut, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10).returncode == 0:
                        if aygit not in self.usb_cikarilan:
                            self.usb_cikarilan.add(aygit)
                            self.ag.olay_ekle('USB bellek çıkarıldı', 'tahta kilitliyken', None, nokta)
                        break
                except (OSError, subprocess.TimeoutExpired):
                    pass

    def _guc(self, ne):
        time.sleep(4)
        if not guc_komutu(ne):
            self.ag.olay_ekle('kapatılamadı' if ne == 'kapat' else 'yeniden başlatılamadı', 'yönetici', None,
                              'İzin verilmedi: README "Uzaktan kapatma" bölümüne bakın')

    def tik(self):
        try:
            if self._tik_ic() is False:
                return
        except Exception:
            import traceback
            traceback.print_exc()  # ajan.log'a düşer; döngü durmaz
        self.kok.after(500, self.tik)

    def _tik_ic(self):
        try:
            while True:
                self._komut_isle(self.gelen.get_nowait())
        except queue.Empty:
            pass
        if self.duyuru_pencere:
            kalan = int(self.duyuru_bitis - time.time())
            if kalan <= 0:
                self.duyuru_kapat()
            else:
                self.duyuru_sure.config(text=f'{kalan} sn sonra kapanır')
                self.duyuru_pencere.lift()
        self._tur = getattr(self, '_tur', 0) + 1
        if self.yakalama_bitti:
            self.yakalama_bitti = False
            if self.durum == 'acik':
                self.mini.deiconify()
                self._mini_konumla()
            yazi, renk = getattr(self, 'mini_mesaj', ('', RENK['yazi']))
            self.mini_yazi.config(text=yazi, fg=renk)
            self.mini_mesaj_bitis = time.time() + 4
        try:
            self._enerji_ve_usb()
        except Exception:  # noqa: BLE001
            import traceback
            traceback.print_exc()
        if self.durum == 'acik' and self.kilit_zamani and simdi_ms() >= self.kilit_zamani:
            self.kilitle('süre doldu')
        if self.durum == 'kilitli':
            if time.time() - self.nonce_zamani > NONCE_OMRU:
                self._yeni_nonce()
            if self.veri_degisti or getattr(self, 'son_cizim_dk', None) != self._dk():
                self.veri_degisti = False
                self._veriyi_ciz()
            self._halka_ciz()
            self._baglanti_ciz()
            if time.time() > self.tus_kilidi and self.kod_mesaj.cget('text').startswith('Çok fazla'):
                self.kod_mesaj.config(text='')
            if self._tur % 4 == 0:
                self._ust_tut()
                if self.duyuru_pencere:
                    self.duyuru_pencere.lift()
            if self.guncelleme_hazir:
                self.kok.destroy()  # calistir.sh yeni paketi yerine koyup yeniden başlatır
                return False
        else:
            kalan = (self.kilit_zamani - simdi_ms()) / 60000 if self.kilit_zamani else 0
            ad = (self.veri.get('tahta') or self.ayar['tahta']).get('ad', '')
            saat = dt.datetime.fromtimestamp(self.kilit_zamani / 1000).strftime('%H:%M') if self.kilit_zamani else ''
            if time.time() < self.mini_mesaj_bitis:
                pass
            elif kalan <= 2:
                self.mini_yazi.config(text=f'{ad} · {max(1, round(kalan))} dk sonra kilitlenecek', fg=RENK['turuncu'])
            else:
                self.mini_yazi.config(text=f'{ad} açık · {saat}\'te kilitlenir', fg=RENK['yazi'])
            if self.gosterim and self.gosterim.poll() is not None and self.gosterim_dugme.winfo_ismapped():
                # tarayıcı kendiliğinden kapandı (öğretmen kapattı); xdg-open hemen biteceği için düğmeyi kaldırmıyoruz
                if self.gosterim.args and self.gosterim.args[0] != 'xdg-open':
                    self.gosterimi_kapat()
            if self.mini_yer and not self.mini_tut:
                self._mini_konumla()  # yazı uzayınca kenardan taşmasın
            self.mini.lift()

    def calistir(self):
        self._yeni_nonce()
        self._veriyi_ciz()
        self._ust_tut()
        self.ag.baslat()
        self.ag.olay_ekle('ajan başladı', '', None, f'sürüm {SURUM}')
        self.kok.after(300, self.tik)
        self.kok.mainloop()


def main():
    p = argparse.ArgumentParser(description='Tahta Anahtarı – Pardus tahta ajanı')
    p.add_argument('--kur', nargs=2, metavar=('SUNUCU', 'KOD'), help='bu bilgisayarı tahta olarak kaydet')
    p.add_argument('--pencere', action='store_true', help='deneme için tam ekran yerine pencerede aç')
    p.add_argument('--surum', action='store_true')
    a = p.parse_args()
    if a.surum:
        print(SURUM)
        return 0
    if a.kur:
        return kur(*a.kur)
    Ajan(pencere_modu=a.pencere).calistir()
    return 0


if __name__ == '__main__':
    sys.exit(main())
