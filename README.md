# Tahta Anahtarı

Pardus kurulu akıllı tahtaları öğretmenin telefonundan açıp kilitleyen sistem.

| Parça | Yer | Ne yapar |
|---|---|---|
| Sunucu | `sunucu/` | Node.js (bağımlılıksız) + SQLite. Render'da çalışır, veriler Turso'da kalıcıdır. |
| Öğretmen uygulaması | `sunucu/public/index.html` | Telefona "ana ekrana ekle" ile kurulan web uygulaması (PWA). |
| Yönetim paneli | `sunucu/public/yonetim.html` | `/yonetim` adresi: öğretmen, tahta, program, günlük. |
| Tahta ajanı | `ajan/` | Pardus'ta çalışan kilit ekranı (Python + tkinter). `dist/tahta-anahtari.pyz` tek dosya. |

## Özellikler (sürüm 0.3)

- Davet karekodu ya da koduyla okula bağlanma (7 gün geçerli, tek kullanımlık). Telefonu bağlı olmayan öğretmenlere toplu davet kartı yazdırma.
- Tahtayı telefondan açma, kilitleme, süreyi 15 dk uzatma. İsteğe bağlı Face ID / parmak izi doğrulaması.
- **İnternetsiz açma:** tahta karekod + 6 haneli sayı gösterir. Telefon öğretmene özel anahtarla kodu hesaplar, tahta ağ olmadan doğrular. 5 yanlış denemede tuş takımı 60 sn kilitlenir.
- Yöneticiye acil kod (her üretim günlüğe yazılır).
- Kendiliğinden kilitlenme: ders bitiminden 5 dk sonra. Ders saati dışında açılırsa 30 dk sonra.
- Kilit ekranında saat, ders ilerleme halkası, sınıfın günlük programı.
- Öğretmenin günlük ve haftalık programı, şu anki ve sıradaki ders kartı.
- Dijital pano yedeğinden (.json) zil saatleri, program ve öğretmenleri içe aktarma.
- Günlük: kim, hangi tahtayı, ne zaman, hangi yöntemle açtı.
- Ajan kendini günceller: sunucuya yeni `.pyz` yüklenince tahtalar kilitliyken yeni sürüme geçer.
- **Ortak hesap** (0.1.1): başka okulun öğretmenleri tek bağlantıyla bağlanır, izinli saat aralığı vardır.
- **Toplu işlemler** (0.2): yönetim panelinden tüm tahtaları açma/kilitleme, bilgisayarları kapatma ya da yeniden başlatma.
- **Duyuru** (0.3): seçili tahtalarda, kilitliyken bile tam ekran duyuru ve zil sesi.
- **Sınıf araçları** (0.3): telefondan ya da tahtaya dokunarak geri sayım, rastgele öğrenci seçici (herkes seçilmeden tekrar etmez), ses düzeyi göstergesi. Tahtada tam ekran açılır.
- **Doküman kamerası** (0.3): telefon kamerası deftere/kitaba tutulur, görüntü tahtada canlı görünür (yaklaşık 3 kare/sn).
- **Tahta ekranını PDF olarak alma** (0.3): "Ekranı kaydet" (telefondan ya da tahtadaki düğmeden). Görüntüler sunucuda 24 saat bellekte durur; telefon bunları PDF yapıp paylaşır (WhatsApp vb.).
- **Yoklama** (0.3): sınıf listesinden dokunarak; panelde güne göre gelmeyenler. Öğrenci listesi e-Okul'dan kopyala-yapıştır ile yüklenir.
- **Ders değişikliği / nöbet** (0.3): panelden girilir; derse girecek öğretmenin telefonunda ve tahtanın kilit ekranında görünür.
- **Arıza bildirimi** (0.3): öğretmen telefondan bildirir; "bilişim sorumlusu" yapılan öğretmen telefonunda görüp kapatır.
- **Enerji ve güvenlik** (0.3): her gün otomatik kapanış saati, kilitliyken ekranı karartma, kilitliyken takılan USB belleği çıkarma.
- **Bağlantı / video gösterme** (0.2): seçili tahtalarda aynı anda bir bağlantı açılır (tam ekran, sesli otomatik oynatma). Kilitli tahta gösterim süresi boyunca açılır. Tahtada "Gösterimi kapat" düğmesi çıkar; kilitlenince gösterim de kapanır.

## Yerelde çalıştırma

```
cd sunucu
node --use-system-ca server.js
```

Adresler: `http://localhost:8090` (öğretmen), `http://localhost:8090/yonetim` (şifre `sunucu/data/yonetici_sifresi.txt`).
Face ID yalnızca HTTPS'te ya da `localhost`'ta çalışır.

Ajanı Windows'ta denemek için: `set TAHTA_DIZIN=...` ile ayrı bir klasör verin, sonra
`python ajan/dist/tahta-anahtari.pyz --kur http://localhost:8090 KOD` ve `python ajan/dist/tahta-anahtari.pyz --pencere` komutlarını çalıştırın (pencereden Esc ile çıkılır).

## Yayına alma (Render + Turso)

1. Turso'da yeni bir veritabanı açın (tahmin ligininkini kullanmayın). Adresini ve erişim anahtarını alın.
2. Bu klasörü yeni bir GitHub deposuna yükleyin.
3. Render → New → Blueprint ile depoyu seçin. `render.yaml` hazırdır. `TURSO_DATABASE_URL` ve `TURSO_AUTH_TOKEN` değerlerini girin.
4. Yönetici şifresi Render → Environment → `YONETICI_SIFRESI` alanındadır.

## Okulda kurulum

1. `/yonetim` → Ders programı → dijital pano yedeğini içe aktarın. Tahtalar ve öğretmenler kendiliğinden oluşur.
2. Tahtalar → ilgili tahtada **Kurulum** → komutu kopyalayın. Tahtada Uçbirim'i açıp komutu yapıştırın.
3. Öğretmenler → **davet kartı yazdır** → kartları dağıtın. Öğretmen kartı telefon kamerasıyla okutur, Ayarlar'dan Face ID'yi açar.

## Ajanı güncelleme

`ajan/src/__main__.py` içindeki `SURUM` değerini artırın, `python ajan/derle.py` çalıştırın, yayına gönderin.

## Uzaktan kapatma

Ajan sırayla `systemctl poweroff`, `loginctl poweroff`, `sudo -n systemctl poweroff` ve logind D-Bus çağrısını dener. Pardus'ta tahtada oturum açık kullanıcıya bu izin normalde verilir. Kapanmazsa günlükte "kapatılamadı" görünür. O tahtada bir kez şunu çalıştırın:

```
echo "$USER ALL=(root) NOPASSWD: /usr/bin/systemctl poweroff, /usr/bin/systemctl reboot" | sudo tee /etc/sudoers.d/tahta-anahtari
sudo chmod 440 /etc/sudoers.d/tahta-anahtari
```

Kapatılan tahta internetten açılamaz. Sabah kendiliğinden açılsın isterseniz BIOS'taki zamanlı açılma (RTC / Power On By Alarm) ayarını kullanın.

## Gösterim

Tarayıcı ayrı bir profille açılır (`~/.config/tahta-anahtari/tarayici`), öğretmenin kendi tarayıcısına dokunulmaz. Önce Chromium / Chrome, yoksa Firefox (kiosk kipi) kullanılır.

## Ekran görüntüsü

Ajan önce X11'den doğrudan (ek program gerekmez), olmazsa `gnome-screenshot`, `xfce4-screenshooter`, `scrot`, `import` gibi kurulu bir programla ekranı yakalar. Wayland oturumunda bu programlardan biri gerekir.

## Notlar

- Tahta kimliği ve öğretmen anahtarları tahtada `~/.config/tahta-anahtari/` klasöründe (izin 600) durur.
- Ajan kapanırsa `calistir.sh` onu 3 sn sonra yeniden ve **kilitli** başlatır.
- Komutlar 60 sn içinde tahtaya ulaşmazsa çalıştırılmaz (geç açılma olmaz).
