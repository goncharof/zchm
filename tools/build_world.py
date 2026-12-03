"""Build src/data/world.json (WorldMap: nodes + road edges) and public/img/map/world.jpg
from the digitized world map «ZChM Karta mira.jpg».

Usage: tools/.venv/bin/python -I tools/build_world.py

The roads are the black lines; the red crosses on them are the cells the party moves through
(1 cell per day, 2 on horseback). Every cross is a node of the graph, so the party can stop on
any of them, and every edge is one step between neighbouring stops:

- location nodes — the pictograms (coordinates read off the scan by eye, ±0.01). The cross painted
  right next to a pictogram is that location's own cell, not a separate stop;
- `kind: 'cross'` — a cross on the road. Coordinates are centroids of the red marks found on the
  scan by colour (r > 135, r − g > 95), checked by eye against the roads;
- `kind: 'fork'` — a place where the road forks and no cross is painted: not a cell and not a
  stop, the party passes it without spending a day. It is a node only so that routes follow the road.

Three forks do have a cross (`j-gold`, `j-hope`, `j-coast`): they are ordinary crosses with three
roads. Ids `j-*` are kept from the earlier, coarser graph (saved games refer to them).
"""
import json, os, sys
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import slug

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'source', 'pdf', 'ZChM Karta mira.jpg')
OUT_IMG_DIR = os.path.join(ROOT, 'public', 'img', 'map')
OUT_IMG = os.path.join(OUT_IMG_DIR, 'world.jpg')
OUT_JSON = os.path.join(ROOT, 'src', 'data', 'world.json')
LOCATIONS = os.path.join(ROOT, 'src', 'data', 'locations.json')
os.makedirs(OUT_IMG_DIR, exist_ok=True)

# (map label, chapter name in «Книга Жизни», x, y)
NODES = [
    ('Замок Чёрного мага',          'Замок Черного мага',          0.105, 0.845),
    ('Чёрные Пещеры',               'Черные пещеры',               0.210, 0.635),
    ('Мёртвый Город',               'Мертвый город',               0.200, 0.370),
    ('Город Жрецов',                'Замок жрецов',                0.255, 0.200),
    ('Крепость Рыцарей',            'Крепость рыцарей',            0.385, 0.285),
    ('Северный Форт',               'Северный форт',               0.355, 0.550),
    ('Золотой Город',               'Золотой город',               0.470, 0.705),
    ('Брошенный Город',             'Брошенный город',             0.520, 0.405),
    ('Замок Короля назгулов',       'Крепость короля назгулов',    0.610, 0.265),
    ('Лихолесье',                   'Лихолесье',                   0.745, 0.335),
    ('Упокоище',                    'Упокоище',                    0.605, 0.545),
    ('Крепость Последней Надежды',  'Крепость последней надежды',  0.810, 0.680),
    ('Рунное Море',                 'Рунное море',                 0.745, 0.810),
    ('Древние Развалины',           'Древние развалины',           0.940, 0.105),
]

# red crosses on the roads: id -> (x, y). Ids x-NN run along the roads below
CROSSES = {
    # Замок Чёрного мага — Чёрные Пещеры — развилка на север и к Северному Форту
    'x-01': (0.1231, 0.8095), 'x-02': (0.1216, 0.7621), 'x-03': (0.1372, 0.7045),
    'j-west': (0.2662, 0.6017),
    # на север: к Мёртвому Городу и Городу Жрецов
    'x-04': (0.2891, 0.5293), 'x-05': (0.2739, 0.4459),
    'x-06': (0.2692, 0.3786), 'x-07': (0.2772, 0.3164),
    # Город Жрецов — Крепость Рыцарей
    'x-08': (0.3017, 0.2722), 'x-09': (0.3370, 0.3183),
    # Крепость Рыцарей — Брошенный Город — Упокоище
    'x-10': (0.4176, 0.3297), 'x-11': (0.4483, 0.3644), 'x-12': (0.4794, 0.3896),
    'x-13': (0.5577, 0.4306), 'x-14': (0.5857, 0.4860), 'x-15': (0.6314, 0.6279),
    # Крепость Рыцарей — Северный Форт
    'x-16': (0.3965, 0.3647), 'x-17': (0.3885, 0.4324), 'x-18': (0.3855, 0.4818), 'x-19': (0.3867, 0.5410),
    # развилка у Пещер — Северный Форт — Золотой Город — на восток
    'x-20': (0.3189, 0.6053), 'x-21': (0.3833, 0.6291), 'x-22': (0.4020, 0.6882),
    'x-23': (0.5105, 0.7549), 'x-24': (0.5560, 0.7471), 'j-gold': (0.5950, 0.7471),
    # к Рунному Морю и Крепости Последней Надежды
    'x-25': (0.6552, 0.7799), 'x-26': (0.7949, 0.7536),
    # от развилки у Золотого Города на северо-восток
    'x-27': (0.6485, 0.6775), 'x-28': (0.7084, 0.6579), 'j-hope': (0.7460, 0.6341),
    # через Лихолесье к Замку Короля назгулов и на побережье
    'x-29': (0.7820, 0.5659), 'x-30': (0.7769, 0.4779), 'x-31': (0.6738, 0.3118),
    'x-32': (0.7731, 0.2588), 'x-33': (0.8231, 0.2271), 'x-34': (0.8634, 0.2049), 'j-coast': (0.8893, 0.1754),
    # прибрежная дорога
    'x-35': (0.8010, 0.5962), 'x-36': (0.8591, 0.5330), 'x-37': (0.8958, 0.4403), 'x-38': (0.8959, 0.3246), 'x-39': (0.8830, 0.2567),
}

# road forks without a cross: id -> (x, y)
FORKS = {
    'f-west': (0.2917, 0.5760),     # к Пещерам / на север / к Северному Форту
    'j-dead': (0.2500, 0.4136),     # поворот на Мёртвый Город
    'f-fort': (0.3540, 0.6070),     # у Северного Форта: на запад / к Золотому Городу
    'f-knights': (0.3990, 0.3320),  # у Крепости Рыцарей: на юг / к Брошенному Городу
    'j-grave': (0.6833, 0.6645),    # южнее Упокоища
}

# roads as chains of neighbouring nodes (map labels or ids of crosses and forks)
ROADS = [
    ['Замок Чёрного мага', 'x-01', 'x-02', 'x-03', 'Чёрные Пещеры', 'j-west', 'f-west'],
    ['f-west', 'x-04', 'x-05', 'j-dead', 'Мёртвый Город'],
    ['j-dead', 'x-06', 'x-07', 'Город Жрецов', 'x-08', 'x-09', 'Крепость Рыцарей', 'f-knights'],
    ['f-knights', 'x-10', 'x-11', 'x-12', 'Брошенный Город', 'x-13', 'x-14', 'Упокоище', 'x-15', 'j-grave'],
    ['f-knights', 'x-16', 'x-17', 'x-18', 'x-19', 'Северный Форт', 'f-fort'],
    ['f-west', 'x-20', 'f-fort', 'x-21', 'x-22', 'Золотой Город', 'x-23', 'x-24', 'j-gold'],
    ['j-gold', 'x-25', 'Рунное Море', 'x-26', 'Крепость Последней Надежды', 'j-hope'],
    ['j-gold', 'x-27', 'j-grave', 'x-28', 'j-hope'],
    ['j-hope', 'x-29', 'x-30', 'Лихолесье', 'x-31', 'Замок Короля назгулов'],
    ['Лихолесье', 'x-32', 'x-33', 'x-34', 'j-coast', 'Древние Развалины'],
    ['j-hope', 'x-35', 'x-36', 'x-37', 'x-38', 'x-39', 'j-coast'],
]


def nearest_location(start, behind, adj, is_loc, order):
    """Ближайшая локация в сторону соседа `start`, если не возвращаться через `behind`"""
    if is_loc(start):
        return start
    seen, queue = {start, behind}, [start]
    while queue:
        level, found = [], []
        for cur in queue:
            for nb in adj[cur]:
                if nb in seen:
                    continue
                seen.add(nb)
                (found if is_loc(nb) else level).append(nb)
        if found:
            return min(found, key=lambda i: order[i])
        queue = level
    return None


def main():
    with open(LOCATIONS, encoding='utf-8') as f:
        loc_ids = {l['name']: l['id'] for l in json.load(f)}

    Image.MAX_IMAGE_PIXELS = None
    im = Image.open(SRC).convert('RGB')
    w = 2400
    im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    im.save(OUT_IMG, 'JPEG', quality=80, optimize=True)

    nodes, by_name = [], {}
    for label, chapter, x, y in NODES:
        assert chapter in loc_ids, f'нет главы {chapter!r} в locations.json'
        node = {'id': slug(label), 'name': label, 'x': x, 'y': y, 'locationId': loc_ids[chapter]}
        nodes.append(node); by_name[label] = node['id']
    for key, (x, y) in CROSSES.items():
        nodes.append({'id': key, 'name': 'Дорога', 'x': x, 'y': y, 'kind': 'cross'}); by_name[key] = key
    for key, (x, y) in FORKS.items():
        nodes.append({'id': key, 'name': 'Развилка', 'x': x, 'y': y, 'kind': 'fork'}); by_name[key] = key
    edges, adj = [], {n['id']: [] for n in nodes}
    for road in ROADS:
        for a, b in zip(road, road[1:]):
            a, b = by_name[a], by_name[b]
            assert b not in adj[a], f'дорога {a} — {b} записана дважды'
            edges.append({'from': a, 'to': b}); adj[a].append(b); adj[b].append(a)
    by_id = {n['id']: n for n in nodes}
    order = {n['id']: i for i, n in enumerate(nodes)}
    for n in nodes:
        assert adj[n['id']], f"к точке {n['id']} не ведёт ни одна дорога"
        if 'kind' not in n:
            continue
        # крест с тремя дорогами — тоже развилка; имя точки дороги — ближайшие локации в каждую сторону от неё
        forked = len(adj[n['id']]) >= 3
        ends = [nearest_location(nb, n['id'], adj, lambda i: 'locationId' in by_id[i], order) for nb in adj[n['id']]]
        between = [by_id[i]['name'] for i in sorted({e for e in ends if e}, key=lambda i: order[i])]
        n['name'] = f"{'Развилка' if forked else 'Дорога'}: {' — '.join(between)}"
    world = {'image': 'img/map/world.jpg', 'width': im.width, 'height': im.height,
             'nodes': nodes, 'edges': edges}
    with open(OUT_JSON, 'w', encoding='utf-8') as f:
        json.dump(world, f, ensure_ascii=False, indent=1)
    print(f'map {im.width}x{im.height} -> {OUT_IMG}')
    print(f'{len(nodes)} nodes, {len(edges)} edges -> {OUT_JSON}')
    for n in nodes:
        print(f"  {n['id']:28s} ({n['x']:.3f}, {n['y']:.3f})  {n.get('locationId', n['name'])}")


if __name__ == '__main__':
    main()
