"""Make small copies of the Bestiary illustrations: public/img/bestiary/<id>.jpg → public/img/bestiary/thumb/<id>.jpg.

The full drawings are 758 px wide (about 190 KB each); the Bestiary grid, the fight tiles and the hero portraits show
them at 26–160 px, so the interface loads the small copy and only the Bestiary article opens the full one.
Needs no source PDFs: it reads the committed JPEGs. Also called at the end of build_bestiary.py.

Usage: tools/.venv/bin/python -I tools/build_thumbs.py
"""
import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'public', 'img', 'bestiary')
OUT = os.path.join(SRC, 'thumb')
# плитка Бестиария на телефоне — около 145 px шириной, на экране с двойной плотностью это 290 px
WIDTH = 320
QUALITY = 78


def build() -> int:
    os.makedirs(OUT, exist_ok=True)
    names = sorted(n for n in os.listdir(SRC) if n.endswith('.jpg'))
    for name in names:
        with Image.open(os.path.join(SRC, name)) as im:
            im = im.convert('RGB')
            height = round(im.height * WIDTH / im.width)
            im.resize((WIDTH, height), Image.LANCZOS).save(os.path.join(OUT, name), 'JPEG', quality=QUALITY, optimize=True, progressive=True)
    # рисунок убрали из Бестиария — убрать и его уменьшенную копию
    for stale in sorted(set(os.listdir(OUT)) - set(names)):
        os.remove(os.path.join(OUT, stale))
    return len(names)


if __name__ == '__main__':
    n = build()
    total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print(f'{n} thumbnails, {total / 1024:.0f} KB in {os.path.relpath(OUT, ROOT)}')
