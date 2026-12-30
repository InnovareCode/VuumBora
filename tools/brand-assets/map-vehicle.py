"""Carro do motorista no mapa: o selo oficial (`packages/ui/assets/brand/master/vuumbora-selo.png`) sem redesenho, sobre uma
silhueta azul-escura que preenche as partes vazadas e contorna o desenho, para não se misturar às ruas do mapa.

Rodar da raiz do repositório: python tools/brand-assets/map-vehicle.py
"""
import numpy as np
from PIL import Image
from scipy import ndimage as nd

SRC = 'packages/ui/assets/brand/master/vuumbora-selo.png'
OUT = 'apps/passenger/assets/map/vehicle'
SIZE = (76, 66)  # pt
NAVY = (6, 12, 24)
OUTLINE, CLOSE, MARGIN = 13, 60, 24

selo = Image.open(SRC).convert('RGBA')
selo = selo.crop(selo.getbbox())
canvas = Image.new('RGBA', (selo.width + 2 * MARGIN, selo.height + 2 * MARGIN))
canvas.paste(selo, (MARGIN, MARGIN))
alpha = np.pad(np.asarray(canvas)[..., 3] > 40, CLOSE * 2)
near = nd.distance_transform_edt(~alpha) <= OUTLINE
# O anel do alfinete é aberto à esquerda: fecha a abertura antes de preencher o miolo.
grown = nd.distance_transform_edt(~alpha) <= CLOSE
closed = nd.distance_transform_edt(nd.binary_fill_holes(grown)) > CLOSE
# Só o miolo do alfinete (à direita dos traços de velocidade e acima da ponta).
yy, xx = np.mgrid[: alpha.shape[0], : alpha.shape[1]]
off = CLOSE * 2 + MARGIN
closed &= (xx > off + selo.width * 0.37) & (yy < off + selo.height * 0.80)
mask = nd.binary_fill_holes(near | closed)[CLOSE * 2 : -CLOSE * 2, CLOSE * 2 : -CLOSE * 2]
soft = nd.gaussian_filter(mask.astype(float), 1.2) * 255
back = Image.new('RGBA', canvas.size, (*NAVY, 0))
back.putalpha(Image.fromarray(soft.astype('uint8')))
back.alpha_composite(canvas)
for scale, suffix in ((1, ''), (2, '@2x'), (3, '@3x'), (4, '@4x')):
    w, h = SIZE[0] * scale, SIZE[1] * scale
    fit = back.copy()
    fit.thumbnail((w, h), Image.LANCZOS)
    out = Image.new('RGBA', (w, h))
    out.paste(fit, ((w - fit.width) // 2, (h - fit.height) // 2))
    out.save(f'{OUT}{suffix}.png', optimize=True)
