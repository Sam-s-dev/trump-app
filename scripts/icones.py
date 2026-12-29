"""Fabrique toutes les icônes à partir de « LOGO APP.png ». Usage : python scripts/icones.py"""
import glob, os
import numpy as np
from PIL import Image

BG = (246, 245, 239)
a = np.array(Image.open('LOGO APP.png').convert('RGB'))
a[a.min(2) > 222] = BG  # fond papier légèrement grainé -> uni, pour pouvoir l'étendre sans raccord visible
logo = Image.fromarray(a)

def icon(size, scale=1.0, wide=None):
    c = Image.new('RGB', (wide or size, size), BG)
    s = round(min(c.size) * scale)
    c.paste(logo.resize((s, s), Image.LANCZOS), ((c.width - s) // 2, (c.height - s) // 2))
    return c

os.makedirs('public/icones', exist_ok=True)
# Le signe occupe 71 % du logo : agrandi pour l'icône normale, laissé tel quel pour l'icône recadrée en rond.
crop = logo.crop((97, 97, 1157, 1157))
for s in (192, 512): crop.resize((s, s), Image.LANCZOS).save(f'public/icones/icone-{s}.png', optimize=True)
icon(512, .96).save('public/icones/icone-ronde-512.png', optimize=True)
crop.resize((180, 180), Image.LANCZOS).save('public/icones/apple-180.png', optimize=True)
crop.resize((48, 48), Image.LANCZOS).save('public/icones/favicon-48.png', optimize=True)

res = 'android/app/src/main/res/'
for f in glob.glob(res + 'mipmap-*/*.png'):
    w = Image.open(f).width
    (icon(w, .72) if 'foreground' in f else crop.resize((w, w), Image.LANCZOS)).save(f)
for f in glob.glob(res + 'drawable*/splash.png'):
    w, h = Image.open(f).size
    icon(h, .6, w).save(f)
