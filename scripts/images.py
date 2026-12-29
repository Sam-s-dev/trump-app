"""Passe les deux illustrations dans la teinte de la charte Étude. Usage : python scripts/images.py"""
import numpy as np
from PIL import Image

STOPS = np.array([[8, 18, 14], [27, 50, 41], [62, 88, 77], [140, 160, 150], [240, 244, 242]], float)

def tint(src, out, lo, hi, width, sat):
    a = np.asarray(Image.open(src).convert('RGB'), float)
    mx, mn = a.max(2), a.min(2)
    # Seules les zones colorées changent : papier, métal et fond blanc restent tels quels.
    m = np.clip(((mx - mn) / np.maximum(mx, 1) - sat[0]) / (sat[1] - sat[0]), 0, 1)[..., None]
    lum = a @ [0.299, 0.587, 0.114]
    t = np.clip((lum - lo) / (hi - lo), 0, 1) * (len(STOPS) - 1)
    tone = np.stack([np.interp(t, range(len(STOPS)), STOPS[:, c]) for c in range(3)], 2)
    im = Image.fromarray(np.uint8(np.clip(a * (1 - m) + tone * m, 0, 255)))
    box = Image.fromarray(np.uint8(np.asarray(im).min(2) < 244) * 255).getbbox()
    im = im.crop((max(0, box[0] - 8), max(0, box[1] - 8), min(im.width, box[2] + 8), min(im.height, box[3] + 8)))
    im.resize((width, round(im.height * width / im.width)), Image.LANCZOS).save(out, quality=90)

tint("image dans l'ecran de connexion.jpg", 'src/assets/connexion.webp', 15, 255, 640, (0.12, 0.4))
tint("image pour ouvrir dossier pirve dans l'applicatoin.jpg", 'src/assets/prive.webp', 60, 300, 640, (0.3, 0.6))
