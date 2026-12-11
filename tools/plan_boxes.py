"""Find the outline of every room on the location plans.

public/img/locations/<id>.jpg + tools/plans/<id>.json → tools/plan_boxes.json  ({ "<id>": { "<room>": [x0, y0, x1, y1] } }, pixels)

The interface opens a plan room by room as the party walks. A room whose walls close around its number is opened
exactly: the white area around the number is flood-filled and its bounding box is taken. Streets, yards and caves have
no closed outline (the fill leaks) or are not rectangular — they get no box and are opened as a round spot. The plan
file can decide by hand: "rooms": { "13": { "at": […], "kind": "…", "outline": false } } — no outline,
"outline": [x0, y0, x1, y1] — this one (a number standing on the wall or capping the end of its corridor).

Run: tools/.venv/bin/python -I tools/plan_boxes.py   (pnpm data:plan-boxes), then pnpm data:plans.
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
PLANS = ROOT / 'tools' / 'plans'
IMAGES = ROOT / 'public' / 'img' / 'locations'
OUT = ROOT / 'tools' / 'plan_boxes.json'

SCALE = 3          # the fill runs on a picture three times smaller: a block with any ink in it is a wall
RING = 5           # seeds around the number (in small pixels): its digits and the holes in them must not decide alone
MIN_AREA = 80      # small px: less is the inside of a digit, not a room
MAX_AREA = .045    # of the page: more is a street or a yard — the fill has leaked out of any room
MIN_FILL = .72     # share of the bounding box the area must cover to count as a rectangular room
PAD = 5            # px of the plan: the box takes the walls in
WALL, LEAK = 255, 254


def room_box(work, at):
    """Bounding box (in plan pixels) of the closed white area around a point, or None.

    `work` is shared by the rooms of a plan: an area found to be a street or a yard stays marked as LEAK,
    so that the rooms standing in it do not fill it again."""
    w, h = work.size
    cx, cy = at[0] // SCALE, at[1] // SCALE
    seeds = [(cx, cy)] + [(cx + dx * RING, cy + dy * RING) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1), (1, -1), (-1, 1))]
    found = []     # [votes, area, bbox, region]
    for x, y in seeds:
        if not (0 <= x < w and 0 <= y < h):
            continue
        v = work.getpixel((x, y))
        if v in (WALL, LEAK):
            continue
        hit = next((r for r in found if r[3].getpixel((x, y))), None)
        if hit:
            hit[0] += 1
            continue
        probe = work.copy()
        ImageDraw.floodfill(probe, (x, y), 128)
        region = probe.point(lambda p: 255 if p == 128 else 0)
        area = region.histogram()[255]
        if area > MAX_AREA * w * h:
            work.paste(LEAK, mask=region)
            continue
        found.append([1, area, region.getbbox(), region])
    # the area must lie around the number itself: in a corridor narrower than the ring most seeds land in the room next
    # door, and its outline would be taken for this room's (both would then open together)
    rooms = [r for r in found if r[1] >= MIN_AREA and r[2][0] - 1 <= cx <= r[2][2] and r[2][1] - 1 <= cy <= r[2][3]]
    if not rooms:
        return None
    _, area, (x0, y0, x1, y1), _ = max(rooms, key=lambda r: r[0])
    if area < MIN_FILL * (x1 - x0) * (y1 - y0):
        return None
    return [max(0, x0 * SCALE - PAD), max(0, y0 * SCALE - PAD), x1 * SCALE + PAD, y1 * SCALE + PAD]


def main():
    out = {}
    for src in sorted(PLANS.glob('*.json')):
        plan = json.loads(src.read_text())
        gray = Image.open(IMAGES / f"{plan['id']}.jpg").convert('L')
        ink = gray.point(lambda v: 255 if v < 150 else 0)
        # a small pixel is a wall if any pixel of its block has ink: walls stay closed after the reduction
        work = ink.resize((gray.width // SCALE, gray.height // SCALE), Image.BOX).point(lambda v: WALL if v else 0)
        boxes = {}
        for n, room in plan['rooms'].items():
            # "outline" in the plan file decides by hand: false — an open place whose "walls" are only the digits of the
            # numbers around it; [x0, y0, x1, y1] — a room whose number stands on its wall or caps its end
            given = room.get('outline')
            box = None if given is False else list(given) if isinstance(given, list) else room_box(work, room['at'])
            if box:
                boxes[n] = box
        out[plan['id']] = boxes
        print(f"{plan['id']:30s} rooms {len(plan['rooms']):3d}  with an outline {len(boxes):3d}")
    OUT.write_text(json.dumps(out, separators=(',', ':')) + '\n')
    print('written:', OUT.relative_to(ROOT))
    if len(sys.argv) > 1:      # preview: boxes over the plans
        for pid, boxes in out.items():
            im = Image.open(IMAGES / f'{pid}.jpg').convert('RGB')
            d = ImageDraw.Draw(im, 'RGBA')
            for box in boxes.values():
                d.rectangle(box, fill=(60, 160, 90, 70), outline=(200, 30, 60, 255), width=2)
            im.save(Path(sys.argv[1]) / f'{pid}.png')


if __name__ == '__main__':
    main()
