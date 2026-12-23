"""Ajanı tek dosyalık paket (dist/tahta-anahtari.pyz) hâline getirir. Sunucu bu dosyayı tahtalara dağıtır."""
import os, re, shutil, zipapp
KOK = os.path.dirname(os.path.abspath(__file__))
SRC, DIST = os.path.join(KOK, 'src'), os.path.join(KOK, 'dist')
surum = re.search(r"^SURUM = '([^']+)'", open(os.path.join(SRC, '__main__.py'), encoding='utf-8').read(), re.M).group(1)
os.makedirs(DIST, exist_ok=True)
for kok, dizinler, _ in os.walk(SRC):
    for d in dizinler:
        if d == '__pycache__':
            shutil.rmtree(os.path.join(kok, d))
zipapp.create_archive(SRC, os.path.join(DIST, 'tahta-anahtari.pyz'), interpreter='/usr/bin/env python3', compressed=True)
open(os.path.join(DIST, 'surum.txt'), 'w').write(surum)
print('Derlendi:', surum)
