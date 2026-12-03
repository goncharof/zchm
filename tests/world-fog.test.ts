// ХАУСРУЛ: карта мира открывается постепенно — партия знает места, где была, и куда от них ведут дороги.
import { describe, expect, it } from 'vitest'
import world from '@/data/world.json'
import type { WorldMap } from '@/types'
import { knownNodes, neighbours, shortestRoute } from '@/engine/world'
import { GameSession, blankGame, migrate } from '@/game/session'
import { walkTo } from './walk'

const W = world as unknown as WorldMap

describe('карта мира открывается постепенно', () => {
  it('в начале известны старт и дороги до ближайших городов и развилок, остальная карта скрыта', () => {
    const g = blankGame('zolotoy-gorod')
    const k = knownNodes(W, g)
    expect([...k.seen]).toEqual(['zolotoy-gorod'])
    // на запад — до Северного Форта (за развилкой у форта) и до следующей развилки; на восток — до креста-развилки
    for (const id of ['x-22', 'x-21', 'f-fort', 'severnyy-fort', 'x-20', 'f-west', 'x-23', 'x-24', 'j-gold']) expect(k.known.has(id), id).toBe(true)
    for (const id of ['j-west', 'chernye-peschery', 'x-04', 'x-19', 'x-25', 'x-27', 'runnoe-more', 'upokoische']) expect(k.known.has(id), id).toBe(false)
    expect(k.known.size).toBeLessThan(W.nodes.length / 3)
  })

  it('переход открывает все точки пути и дороги от них', () => {
    const s = new GameSession(blankGame('zolotoy-gorod'), W)
    s.quickStart()
    const start = s.state.worldNodeId!
    const route = shortestRoute(W, start, 'upokoische')!
    walkTo(s, 'upokoische')
    const k = knownNodes(W, s.state)
    for (const id of route.nodes) expect(k.seen.has(id), id).toBe(true)
    for (const nb of neighbours(W, 'upokoische')) expect(k.known.has(nb), nb).toBe(true)
    // с любой клетки, где стоит партия, видны соседние: тупика в тумане нет
    for (const n of W.nodes.filter((x) => x.kind !== 'fork')) {
      const at = knownNodes(W, { seenNodes: [n.id], worldNodeId: n.id })
      for (const nb of neighbours(W, n.id)) expect(at.known.has(nb), `${n.id} → ${nb}`).toBe(true)
      // и хотя бы одна клетка за каждой развилкой без креста рядом
      for (const nb of neighbours(W, n.id).filter((id) => W.nodes.find((x) => x.id === id)?.kind === 'fork')) {
        for (const beyond of neighbours(W, nb)) expect(at.known.has(beyond), `${n.id} → ${nb} → ${beyond}`).toBe(true)
      }
    }
  })

  it('старое сохранение: известны старт, место партии и локации с пройденными помещениями', () => {
    const g = blankGame('zolotoy-gorod')
    delete g.seenNodes
    const other = W.nodes.find((n) => n.locationId && n.id !== 'zolotoy-gorod' && n.locationId !== 'zamok-chernogo-maga')!
    g.visited[other.locationId!] = [1]
    const k = knownNodes(W, migrate(g))
    expect(k.seen.has('zolotoy-gorod')).toBe(true)
    expect(k.seen.has(other.id)).toBe(true)
  })

  it('смена стартовой точки сбрасывает разведанное', () => {
    const s = new GameSession(blankGame('zolotoy-gorod'), W)
    const alt = W.nodes.find((n) => n.locationId && n.id !== 'zolotoy-gorod' && n.locationId !== 'zamok-chernogo-maga')!
    s.setStart(alt.id)
    expect(s.state.seenNodes).toEqual([alt.id])
  })
})
