/** Карта мира: путь по дорогам от клетки к клетке, дни пути, случайные встречи. */
import type { WorldMap } from '@/types'
import { k6, roll } from './dice'

export interface Route {
  /** все точки пути по порядку, с исходной; развилки без креста — тоже (по ним рисуется линия) */
  nodes: string[]
  /** клеток до цели — дней пути пешком (стр. 12: клетка в день) */
  days: number
}

/** Точка, где партия может стоять: локация или крест. Развилка без креста — не клетка */
function isStop(world: WorldMap, id: string): boolean {
  return world.nodes.find((n) => n.id === id)?.kind !== 'fork'
}

export function neighbours(world: WorldMap, nodeId: string): string[] {
  return world.edges.filter((e) => e.from === nodeId || e.to === nodeId).map((e) => (e.from === nodeId ? e.to : e.from))
}

/** Кратчайший путь по клеткам: шаг на клетку — день, проход развилки без креста дня не стоит */
export function shortestRoute(world: WorldMap, from: string, to: string): Route | null {
  if (from === to) return { nodes: [from], days: 0 }
  const dist = new Map<string, number>([[from, 0]])
  const prev = new Map<string, string>()
  const done = new Set<string>()
  for (;;) {
    let cur: string | undefined
    for (const [id, d] of dist) if (!done.has(id) && (cur === undefined || d < dist.get(cur)!)) cur = id
    if (cur === undefined) return null
    if (cur === to) break
    done.add(cur)
    for (const nb of neighbours(world, cur)) {
      const d = dist.get(cur)! + (isStop(world, nb) ? 1 : 0)
      if (!dist.has(nb) || d < dist.get(nb)!) { dist.set(nb, d); prev.set(nb, cur) }
    }
  }
  const nodes = [to]
  while (nodes[0] !== from) nodes.unshift(prev.get(nodes[0])!)
  return { nodes, days: dist.get(to)! }
}

/** Клетки пути по порядку, без исходной: на них партия заканчивает дни */
export function routeStops(world: WorldMap, route: Route): string[] {
  return route.nodes.slice(1).filter((id) => isStop(world, id))
}

/** Клеток в день: пешком — одна, верхом — две (стр. 22), на призрачном драконе — три (стр. 39) */
export function travelSpeed(mounted: boolean, flying: boolean): number {
  return flying ? 3 : mounted ? 2 : 1
}

/** Что партия знает о карте мира. ХАУСРУЛ: карта открывается постепенно — видны места, где партия была (seen), и дороги
 *  от них до ближайших локаций и развилок (known); остальное скрыто туманом. Локация с пройденными помещениями считается
 *  посещённой и в старых сохранениях, где пути партии ещё не записывались. */
export function knownNodes(world: WorldMap, state: { seenNodes?: string[]; worldNodeId: string | null; startNodeId?: string | null; visited?: Record<string, number[]> }): { seen: Set<string>; known: Set<string> } {
  const seen = new Set<string>(state.seenNodes ?? [])
  if (state.worldNodeId) seen.add(state.worldNodeId)
  if (state.startNodeId) seen.add(state.startNodeId)
  for (const n of world.nodes) if (n.locationId && (state.visited?.[n.locationId]?.length ?? 0) > 0) seen.add(n.id)
  const byId = new Map(world.nodes.map((n) => [n.id, n]))
  // дорога просматривается до ближайшей локации или креста-развилки и не дальше второй развилки без креста:
  // что за ними — видно, когда партия подойдёт
  const ends = (id: string) => !!byId.get(id)?.locationId || (byId.get(id)?.kind === 'cross' && neighbours(world, id).length >= 3)
  const forks = new Map<string, number>([...seen].map((id) => [id, 0]))
  const queue = [...seen]
  while (queue.length) {
    const cur = queue.shift()!
    const passed = forks.get(cur)!
    for (const nb of neighbours(world, cur)) {
      const n = passed + (byId.get(nb)?.kind === 'fork' ? 1 : 0)
      if (forks.has(nb) && forks.get(nb)! <= n) continue
      forks.set(nb, n)
      if (!seen.has(nb) && !ends(nb) && n < 2) queue.push(nb)
    }
  }
  const known = new Set(forks.keys())
  return { seen, known }
}

/** ХАУСРУЛ: за день пути к6, на 1–2 — случайная встреча из главы «Дорога» (номер её параграфа) */
export function rollRoadEncounter(roadParagraphNumbers: number[]): number | null {
  return k6() <= 2 && roadParagraphNumbers.length ? roadParagraphNumbers[roll(roadParagraphNumbers.length) - 1] : null
}

/** Локации с лавкой и трактиром (ХАУСРУЛ: города и крепости) */
export const SERVICES: Record<string, ('shop' | 'tavern')[]> = {
  'zolotoy-gorod': ['shop', 'tavern'],
  'krepost-rytsarey': ['shop', 'tavern'],
  'zamok-zhretsov': ['shop', 'tavern'],
  'mertvyy-gorod': ['tavern'],
  'krepost-korolya-nazgulov': ['tavern'],
  'krepost-posledney-nadezhdy': ['shop', 'tavern'],
  'broshennyy-gorod': ['shop', 'tavern'],
  'severnyy-fort': ['shop', 'tavern'],
}
