"""Ícone de notificação do Android: o contorno do selo oficial em branco sobre transparente (o sistema só usa o alfa).

Rodar da raiz do repositório: python tools/brand-assets/notification-icon.py
"""
from PIL import Image

SIZE, MARGIN = 96, 4

selo = Image.open('packages/ui/assets/brand/master/vuumbora-selo.png').convert('RGBA')
alpha = selo.crop(selo.getbbox()).getchannel('A')
alpha.thumbnail((SIZE - 2 * MARGIN, SIZE - 2 * MARGIN), Image.LANCZOS)
mask = Image.new('L', (SIZE, SIZE))
mask.paste(alpha, ((SIZE - alpha.width) // 2, (SIZE - alpha.height) // 2))
icon = Image.new('RGBA', (SIZE, SIZE), (255, 255, 255, 0))
icon.putalpha(mask)
for app in ('passenger', 'driver'):
    icon.save(f'apps/{app}/assets/notification-icon.png', optimize=True)
