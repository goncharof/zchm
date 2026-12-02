"""Build the decorative assets of the interface from the digitised box.

source/pdf → src/assets/brand/
  scroll.png    nine-slice frame: the torn scroll every page of the Book of Life is drawn on
  flourish.png  the ornament with a shield from the bottom of a page (alpha mask, the page number removed)
  frieze.jpg    a strip of the carved green stone that frames the box lid (tiles horizontally)

Run: tools/.venv/bin/python -I tools/build_brand.py   (pnpm data:brand)
The slice sizes for `border-image` are printed at the end; they are mirrored in src/style.css (.paragraph-text).
"""
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'source' / 'pdf'
OUT = ROOT / 'src' / 'assets' / 'brand'

SCALE = 3                 # render scale of the page; the scroll is shown at 1/3 of it (the size it has in the book)
PARCHMENT = (229, 216, 184)   # --parchment
BURNT = (176, 146, 96)        # the edge of the sheet, darkened
INK = (58, 40, 22)

# slice sizes in render pixels (multiples of 3: the result is saved at 2/3 — two device pixels per CSS pixel)
LW, RW, TH, BH = 300, 330, 120, 171   # left/right slice width, top/bottom slice height
TILE = 240                             # length of an edge tile
MARGIN = 18                            # where the edge of the sheet sits inside a slice at the joints
MARGIN_R = 72                          # on the right the curls of the scroll stick out past the edge of the sheet


def mask(img, fn):
    return img.point(lambda v: 255 if fn(v) else 0)


def scroll_page():
    """Render a page, return (gray, outside mask, outline-ink mask)."""
    pdf = pdfium.PdfDocument(str(SRC / 'ZChM Kniga Zhizni.pdf'))
    gray = pdf[1].render(scale=SCALE).to_pil().convert('L')
    ink = mask(gray, lambda v: v < 170)
    # the outline is drawn with gaps: a wide barrier keeps the flood fill out of the sheet
    barrier = ink.filter(ImageFilter.MaxFilter(9))
    flood = barrier.copy()
    ImageDraw.floodfill(flood, (0, 0), 128)
    outside = ImageChops.multiply(mask(flood, lambda v: v == 128).filter(ImageFilter.MaxFilter(9)), ImageChops.invert(ink))
    # ink connected to the outside is the outline; text, the logo and the ornament are not
    joined = ImageChops.lighter(outside, ink.filter(ImageFilter.MaxFilter(3)))
    ImageDraw.floodfill(joined, (0, 0), 128)
    outline = ImageChops.subtract(mask(joined, lambda v: v == 128), outside)
    return gray, outside, outline


def paint_scroll(gray, outside, outline):
    """Parchment sheet with a darkened edge and the original outline in ink; transparent outside."""
    w, h = gray.size
    sheet = Image.new('RGB', (w, h), PARCHMENT)
    edge = outside.filter(ImageFilter.GaussianBlur(26)).point(lambda v: min(255, int(v * 1.25)))
    sheet.paste(BURNT, mask=edge)
    # a slightly heavier line than in print: at the size of the interface a hairline is lost
    line = ImageChops.multiply(ImageChops.invert(gray.filter(ImageFilter.MinFilter(3))), outline.filter(ImageFilter.MaxFilter(5)))
    sheet.paste(INK, mask=line)
    alpha = ImageChops.invert(outside).filter(ImageFilter.GaussianBlur(1.2))
    sheet.putalpha(alpha)
    return sheet


class Edges:
    """Where the sheet begins in every row and column, and how far a tear reaches into it."""

    def __init__(self, outside, outline):
        self.w, self.h = outside.size
        shape = ImageChops.invert(outside)
        self.left, self.right, self.lreach, self.rreach = {}, {}, {}, {}
        for y in range(self.h):
            bb = shape.crop((0, y, self.w, y + 1)).getbbox()
            if not bb:
                continue
            self.left[y], self.right[y] = bb[0], bb[2] - 1
            lb = outline.crop((bb[0], y, bb[0] + 200, y + 1)).getbbox()
            rb = outline.crop((bb[2] - 200, y, bb[2], y + 1)).getbbox()
            self.lreach[y] = lb[2] if lb else 0
            self.rreach[y] = 200 - rb[0] if rb else 0
        self.top, self.bot, self.treach, self.breach = {}, {}, {}, {}
        for x in range(self.w):
            bb = shape.crop((x, 0, x + 1, self.h)).getbbox()
            if not bb:
                continue
            self.top[x], self.bot[x] = bb[1], bb[3] - 1
            tb = outline.crop((x, bb[1], x + 1, bb[1] + 200)).getbbox()
            b2 = outline.crop((x, bb[3] - 200, x + 1, bb[3])).getbbox()
            self.treach[x] = tb[3] if tb else 0
            self.breach[x] = 200 - b2[1] if b2 else 0


def pick_tile(pos, reach, lo, hi, want):
    """A stretch of an edge that repeats without a seam: calm ends with the same slope, one modest tear.

    The edge of the sheet drifts, so the two ends rarely sit at the same distance: the drift is taken out by a shear.
    Returns (start, length, drift)."""
    best = None
    for s in range(lo, hi - int(want * 1.3), 2):
        for n in range(int(want * .8), int(want * 1.3)):
            e = s + n
            drift = pos[e] - pos[s]
            if abs(drift) > 24 or abs((pos[s + 8] - pos[s]) - (pos[e + 8] - pos[e])) > 1:
                continue
            if max(reach[k] for k in list(range(s - 6, s + 10)) + list(range(e - 6, e + 10))) > 9:
                continue
            span = [pos[k] - drift * (k - s) / n for k in range(s, e)]
            tear = max(reach[k] for k in range(s, e))
            score = (max(span) - min(span)) + abs(tear - 34) * .6 + abs(n - want) * .05 + abs(drift) * .4
            if best is None or score < best[0]:
                best = (score, s, n, drift)
    if best is None:
        raise SystemExit('no seamless stretch of the edge found')
    return best[1:]


def build_scroll():
    gray, outside, outline = scroll_page()
    sheet = paint_scroll(gray, outside, outline)
    e = Edges(outside, outline)
    w, h = sheet.size
    m, mr = MARGIN, MARGIN_R

    def solve(fx, fy, x0, y0):
        for _ in range(12):
            x0 = fx(y0)
            y0 = fy(x0)
        return x0, y0

    # corners: shifted so that the edge of the sheet leaves each of them at MARGIN from the side of the slice
    tl = solve(lambda y: e.left[y + TH] - m, lambda x: e.top[x + LW] - m, 180, 70)
    tr = solve(lambda y: e.right[y + TH] - (RW - 1 - mr), lambda x: e.top[x - 1] - m, w - 350, 40)
    bl = solve(lambda y: e.left[y - 1] - m, lambda x: e.bot[x + LW] - (BH - 1 - m), 140, h - 220)
    br = solve(lambda y: e.right[y - 1] - (RW - 1 - mr), lambda x: e.bot[x - 1] - (BH - 1 - m), w - 350, h - 220)
    # edge tiles between the corners
    ls, ln, ld = pick_tile(e.left, e.lreach, 420, 2280, TILE)
    rs, rn, rd = pick_tile(e.right, e.rreach, 420, 2280, TILE)
    ts, tn, td = pick_tile(e.top, e.treach, 640, 1420, TILE)
    bs, bn, bd = pick_tile(e.bot, e.breach, 640, 1420, TILE)

    out = Image.new('RGBA', (LW + TILE + RW, TH + TILE + BH), (0, 0, 0, 0))
    pad = 30

    def corner(at, size, to):
        out.paste(sheet.crop((at[0], at[1], at[0] + size[0], at[1] + size[1])), to)

    def side(x0, y0, n, drift, width, to):
        """A tile of a vertical edge: rows y0..y0+n, sheared so that it ends where it starts, stretched to TILE."""
        piece = sheet.crop((x0 - pad, y0, x0 + width + pad, y0 + n))
        piece = piece.transform((width, n), Image.AFFINE, (1, drift / n, pad, 0, 1, 0), Image.BICUBIC)
        out.paste(piece.resize((width, TILE), Image.LANCZOS), to)

    def lintel(x0, y0, n, drift, height, to):
        piece = sheet.crop((x0, y0 - pad, x0 + n, y0 + height + pad))
        piece = piece.transform((n, height), Image.AFFINE, (1, 0, 0, drift / n, 1, pad), Image.BICUBIC)
        out.paste(piece.resize((TILE, height), Image.LANCZOS), to)

    corner(tl, (LW, TH), (0, 0))
    corner(tr, (RW, TH), (LW + TILE, 0))
    corner(bl, (LW, BH), (0, TH + TILE))
    corner(br, (RW, BH), (LW + TILE, TH + TILE))
    side(e.left[ls] - m, ls, ln, ld, LW, (0, TH))
    side(e.right[rs] - (RW - 1 - mr), rs, rn, rd, RW, (LW + TILE, TH))
    lintel(ts, e.top[ts] - m, tn, td, TH, (LW, 0))
    lintel(bs, e.bot[bs] - (BH - 1 - m), bn, bd, BH, (LW, TH + TILE))
    out.paste(Image.new('RGBA', (TILE, TILE), PARCHMENT + (255,)), (LW, TH))

    k = 2 / SCALE
    final = out.resize((round(out.width * k), round(out.height * k)), Image.LANCZOS)
    final.save(OUT / 'scroll.png', optimize=True)
    print('scroll.png', final.size, 'slices (top right bottom left):', round(TH * k), round(RW * k), round(BH * k), round(LW * k),
          '| css px:', TH // SCALE, RW // SCALE, BH // SCALE, LW // SCALE)
    print('  tiles: left', (ls, ln, ld), 'right', (rs, rn, rd), 'top', (ts, tn, td), 'bottom', (bs, bn, bd), '| corners', tl, tr, bl, br)


def build_flourish():
    """The ornament at the foot of a page. The page number in the shield is removed: the interface writes its own."""
    gray, _, outline = scroll_page()
    w, h = gray.size
    # without the outline of the scroll only the ornament is left in this band of the page
    art = ImageChops.lighter(gray, outline.filter(ImageFilter.MaxFilter(7))).crop((300, h - 290, w - 300, h - 100))
    bb = mask(art, lambda v: v < 150).getbbox()
    art = art.crop((bb[0] - 6, bb[1] - 6, bb[2] + 6, bb[3] + 6))
    cx = art.width // 2
    ImageDraw.Draw(art).rectangle((cx - 30, 40, cx + 30, 98), fill=255)
    alpha = ImageOps.autocontrast(ImageChops.invert(art), cutoff=(0, 2))
    k = 2 / SCALE
    alpha = alpha.resize((round(alpha.width * k), round(alpha.height * k)), Image.LANCZOS)
    img = Image.new('RGBA', alpha.size, (255, 255, 255, 0))
    img.putalpha(alpha)
    img.save(OUT / 'flourish.png', optimize=True)
    print('flourish.png', img.size)


def build_frieze():
    """A stretch of the lid's carved frame, laid flat and mirrored so that it repeats without a seam."""
    Image.MAX_IMAGE_PIXELS = None
    lid = Image.open(SRC / 'ZChM Korobra - kryshka.jpg').convert('L')
    band = lid.crop((0, 400, 270, lid.height - 400)).rotate(-90, expand=True)   # the left side: its inner edge is now the bottom
    part = band.crop((880, 0, 3240, 270))
    height = 44
    part = part.resize((round(part.width * height / part.height), height), Image.LANCZOS)
    part = ImageOps.autocontrast(part, cutoff=(2, 1))
    strip = Image.new('L', (part.width * 2, height))
    strip.paste(part, (0, 0))
    strip.paste(ImageOps.mirror(part), (part.width, 0))
    # the scan is noisy in colour: keep the relief, give it the green of the frame
    frieze = ImageOps.colorize(strip, black=(4, 7, 6), mid=(38, 84, 62), white=(170, 232, 196), midpoint=120)
    frieze.save(OUT / 'frieze.jpg', quality=84, optimize=True)
    print('frieze.jpg', frieze.size)


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    build_scroll()
    build_flourish()
    build_frieze()
