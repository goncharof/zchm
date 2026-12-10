// ХАУСРУЛ: проверка удачи этапа книги — одна на партию: неудачу не перебрасывают до удачи (docs/RULES.md).
import { afterEach, describe, expect, it } from 'vitest'
import world from '@/data/world.json'
import { idx } from '@/data'
import type { WorldMap } from '@/types'
import { seededRng, setRng } from '@/engine/dice'
import { GameSession, blankGame } from '@/game/session'
import { allNodes, paragraphTree } from '@/game/tree'

const W = world as unknown as WorldMap
afterEach(() => setRng(seededRng(1)))

/** первый этап книги с проверкой удачи и исходом «не удалось» */
function luckPlace(): { loc: string; n: number; id: string; target: number } {
  for (const loc of idx.locationById.values()) for (const p of loc.paragraphs) for (const x of allNodes(paragraphTree(p))) {
    if (x.hints?.luck?.length && x.then?.some((c) => c.on === 'fail')) return { loc: loc.id, n: p.n, id: x.id, target: x.hints.luck[0] }
  }
  throw new Error('в книге нет этапа с проверкой удачи')
}

describe('проверка удачи этапа — одна на партию', () => {
  it('после неудачи второй бросок на том же этапе не принимается; после удачи — тоже', () => {
    const at = luckPlace()
    const place = `${at.loc}:${at.n}:${at.id}`
    const s = new GameSession(blankGame(), W)
    s.quickStart()
    const [a, b] = s.state.heroes
    setRng(() => 0) // к18 = 1
    expect(s.luckCheck(a.uid, at.target, place).ok).toBe(false)
    expect(s.state.claimed).toContain(`${place}:fail`)
    setRng(() => 0.999) // к18 = 18
    expect(() => s.luckCheck(a.uid, at.target, place)).toThrow(/уже испытали/)
    // и другим героем тоже: проверка одна на партию
    expect(() => s.luckCheck(b.uid, at.target, place)).toThrow(/уже испытали/)
    expect(s.state.claimed).not.toContain(`${place}:ok`)
    // «Возврат времени» снимает отметку провала — тогда бросают заново
    s.unclaim(`${place}:fail`)
    expect(s.luckCheck(b.uid, at.target, place).ok).toBe(true)
    expect(() => s.luckCheck(a.uid, at.target, place)).toThrow(/уже испытали/)
  })

  it('проверка без места книги (решение стола, пульт ведущего) повторяется сколько угодно', () => {
    const s = new GameSession(blankGame(), W)
    s.quickStart()
    const h = s.state.heroes[0]
    setRng(() => 0)
    expect(s.luckCheck(h.uid, 12).ok).toBe(false)
    setRng(() => 0.999)
    expect(s.luckCheck(h.uid, 12).ok).toBe(true)
  })
})
