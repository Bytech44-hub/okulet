#!/bin/bash
# Tahta Anahtarı – Pardus tahta kurulumu
# Kullanım (yönetim panelindeki komut):  wget -qO- __SUNUCU__/kur.sh | bash -s KURULUM_KODU
set -e
SUNUCU="__SUNUCU__"
KOD="$1"
HEDEF="$HOME/.local/share/tahta-anahtari"

if [ -z "$KOD" ]; then
  echo "Kurulum kodu eksik. Yönetim panelindeki komutu olduğu gibi kopyalayın."
  exit 1
fi

echo "== Tahta Anahtarı kuruluyor =="
if ! command -v python3 >/dev/null; then
  echo "python3 bulunamadı; kuruluyor (yönetici şifresi istenebilir)..."
  sudo apt-get update && sudo apt-get install -y python3 python3-tk
fi
if ! python3 -c "import tkinter" 2>/dev/null; then
  echo "python3-tk kuruluyor (yönetici şifresi istenebilir)..."
  sudo apt-get install -y python3-tk
fi

mkdir -p "$HEDEF" "$HOME/.config/autostart"
echo "Ajan indiriliyor..."
wget -qO "$HEDEF/tahta-anahtari.pyz.yeni" "$SUNUCU/ajan/tahta-anahtari.pyz"
mv -f "$HEDEF/tahta-anahtari.pyz.yeni" "$HEDEF/tahta-anahtari.pyz"

python3 "$HEDEF/tahta-anahtari.pyz" --kur "$SUNUCU" "$KOD"

cat > "$HEDEF/calistir.sh" <<'BETIK'
#!/bin/bash
# Ajan kapanırsa (çökme, güncelleme ya da kapatılma) 3 sn sonra yeniden başlar.
cd "$HOME/.local/share/tahta-anahtari" || exit 1
exec 9>"$HOME/.local/share/tahta-anahtari/.kilit"
flock -n 9 || exit 0   # zaten çalışıyor
while true; do
  [ -f guncel.pyz ] && mv -f guncel.pyz tahta-anahtari.pyz
  if [ -f ajan.log ] && [ "$(stat -c %s ajan.log)" -gt 1000000 ]; then mv -f ajan.log ajan.log.1; fi
  python3 tahta-anahtari.pyz >> ajan.log 2>&1
  sleep 3
done
BETIK
chmod +x "$HEDEF/calistir.sh"

cat > "$HOME/.config/autostart/tahta-anahtari.desktop" <<MASAUSTU
[Desktop Entry]
Type=Application
Name=Tahta Anahtarı
Comment=Akıllı tahta kilidi
Exec=$HEDEF/calistir.sh
Terminal=false
NoDisplay=true
X-GNOME-Autostart-enabled=true
MASAUSTU

# Eski kopya çalışıyorsa durdur, yenisini başlat
pkill -f "tahta-anahtari.pyz" 2>/dev/null || true
if ! pgrep -f "tahta-anahtari/calistir.sh" >/dev/null; then
  nohup "$HEDEF/calistir.sh" >/dev/null 2>&1 &
fi
echo "== Kurulum tamamlandı. Kilit ekranı birkaç saniye içinde açılır. =="
echo "Tahta her açılışta kilitli başlar."
