// Особые вещи Книги Жизни (в лавке их нет): меч тролля, волшебная клюка, коробочка, шишки, кольцо волшебника.
// Что каждая делает — дословно из книги; как это отыграно — docs/DECISIONS.md, «Особые вещи книги».
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { idx } from '@/data'
import { seededRng, setRng } from '@/engine/dice'
import { canUseWeapon, heroWeapons } from '@/engine/character'
import { checkEnd } from '@/engine/combat'
import { salePrice } from '@/engine/inventory'
import type { Hero } from '@/engine/model'
import { findNode, paragraphTree } from '@/game/tree'
import { GameSession, blankGame } from '@/game/session'
import { hintOffers } from '../server/gm/offers'

beforeEach(() => setRng(seededRng(21)))
afterEach(() => setRng(seededRng(1)))

function party() {
  const s = new GameSession(blankGame(), null)
  s.quickStart()
  const [warrior, mage, priest, thief] = s.heroes
  return { s, warrior, mage, priest, thief }
}
const has = (h: Hero, ref: string) => h.inventory.filter((e) => e.ref === ref).reduce((n, e) => n + e.qty, 0)
const entryOf = (h: Hero, ref: string) => h.inventory.find((e) => e.ref === ref)!
/** Бой в ближней фазе, ход героев; у монстра столько жизней, что он переживёт любой удар, опыта за него нет */
function fight(s: GameSession, monsterId = 'ogr') {
  s.startEncounter([{ monsterId, count: 1 }])
  const c = s.combat!
  c.phase = 'melee'; c.turn = 'heroes'; c.acted = []
  const m = c.monsters[0]
  m.lives = m.maxLives = 500
  // без опыта за удар: новый уровень прибавил бы герою жизней посреди проверки
  m.points = 0
  return { c, m }
}
const node = (loc: string, n: number, id: string) => findNode(paragraphTree(idx.locationById.get(loc)!.paragraphs.find((p) => p.n === n)!), id)!

describe('особые вещи книги: откуда берутся', () => {
  it('в лавке их нет: не купить и не продать; в таблице оружия правил их тоже нет', () => {
    const { s, warrior } = party()
    warrior.money = 1000
    for (const id of ['volshebnyy-mech-trollya', 'volshebnaya-klyuka', 'korobochka', 'shishki']) {
      const w = idx.weapon(id)
      expect(w.book, id).toBe(true)
      expect(w.price, id).toBe(0)
      expect(() => s.buyItem(warrior.uid, 'weapon', id), id).toThrow(/в лавке нет/)
      s.giveItem(warrior.uid, 'weapon', id)
      expect(salePrice(entryOf(warrior, id), idx), id).toBe(0)
    }
    expect(warrior.money).toBe(1000)
  })

  it('размечены там, где их даёт книга, и ведущий предлагает взять', () => {
    const places: [string, number, string, string][] = [
      ['drevnie-razvaliny', 23, 'a', 'Взять: волшебный меч тролля'],
      ['doroga', 3, 'a', 'Взять: коробочка'],
      ['doroga', 92, 'c', 'Взять: волшебная клюка'],
      ['doroga', 121, 'b', 'Взять: шишки'],
      ['doroga', 88, 'd', 'Взять: кольцо волшебника'],
    ]
    for (const [loc, n, id, label] of places) expect(hintOffers(node(loc, n, id).hints, { loc, n, id }).map((o) => o.label), `${loc} § ${n}`).toContain(label)
    // § 3: что делает коробочка — пометка ведущего, игроки узнают в бою; § 92: клюка — только тому, кто заплатил за рассказ
    expect(node('doroga', 3, 'a').text.find((t) => /теряет 7 жизней/.test(t.t))?.gm).toBe(true)
    expect(node('doroga', 92, 'b').hints?.items).toBeUndefined()
    // § 88: кольцо — либо вернуть за 20 монет, либо оставить себе
    expect(node('doroga', 88, 'b').exclusive).toBe(true)
    expect(node('doroga', 88, 'c').hints?.coins).toEqual([20])
  })

  it('одна находка — столько применений, сколько говорит книга: коробочка 5, клюка 3, шишек от 2 до 36', () => {
    const { s, warrior } = party()
    s.giveItem(warrior.uid, 'weapon', 'korobochka')
    s.giveItem(warrior.uid, 'weapon', 'volshebnaya-klyuka')
    expect(has(warrior, 'korobochka')).toBe(5)
    expect(has(warrior, 'volshebnaya-klyuka')).toBe(3)
    const seen = new Set<number>()
    for (let i = 0; i < 60; i++) { const p = party(); p.s.giveItem(p.warrior.uid, 'weapon', 'shishki'); seen.add(has(p.warrior, 'shishki')) }
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(2)
    expect(Math.max(...seen)).toBeLessThanOrEqual(36)
    expect(seen.size).toBeGreaterThan(8)
  })

  it('кольцо волшебника продаётся за 30 монет', () => {
    const { s, warrior } = party()
    s.giveItem(warrior.uid, 'trophy', 'koltso-volshebnika')
    const before = warrior.money
    s.sellItem(warrior.uid, entryOf(warrior, 'koltso-volshebnika').uid)
    expect(warrior.money).toBe(before + 30)
  })
})

describe('особые вещи книги: в бою', () => {
  it('меч тролля: атаки 20–25, при первом же попадании ломается; меч — не всякому классу', () => {
    const { s, warrior, mage } = party()
    s.giveItem(warrior.uid, 'weapon', 'volshebnyy-mech-trollya')
    s.equipItem(warrior.uid, entryOf(warrior, 'volshebnyy-mech-trollya').uid, 'rightHand')
    expect(canUseWeapon(idx.cls('mage'), idx.weapon('volshebnyy-mech-trollya'))).toBe(false)
    expect(() => { s.giveItem(mage.uid, 'weapon', 'volshebnyy-mech-trollya'); s.equipItem(mage.uid, entryOf(mage, 'volshebnyy-mech-trollya').uid) }).toThrow(/не может пользоваться/)
    const { m } = fight(s)
    m.defense = 1
    s.attack(warrior.uid, 'rightHand', m.uid)
    const lost = 500 - m.lives
    expect(lost).toBeGreaterThanOrEqual(20)
    expect(lost).toBeLessThanOrEqual(25)
    expect(has(warrior, 'volshebnyy-mech-trollya')).toBe(0)
    expect(warrior.equipment.rightHand).toBeUndefined()
    expect(s.state.log.some((e) => e.text === 'Волшебный меч тролля ломается.')).toBe(true)
  })

  it('меч тролля при промахе цел', () => {
    const { s, warrior } = party()
    s.giveItem(warrior.uid, 'weapon', 'volshebnyy-mech-trollya')
    s.equipItem(warrior.uid, entryOf(warrior, 'volshebnyy-mech-trollya').uid, 'rightHand')
    const { m } = fight(s)
    m.defense = 99
    s.attack(warrior.uid, 'rightHand', m.uid)
    expect(m.lives).toBe(500)
    expect(has(warrior, 'volshebnyy-mech-trollya')).toBe(1)
  })

  it('волшебная клюка: попадание снимает ровно 15 жизней и 2 у владельца, действует три раза; годится и жрецу', () => {
    const { s, priest } = party()
    s.giveItem(priest.uid, 'weapon', 'volshebnaya-klyuka')
    s.equipItem(priest.uid, entryOf(priest, 'volshebnaya-klyuka').uid, 'rightHand')
    priest.strength = 3
    const { c, m } = fight(s)
    m.defense = 1
    const lives = priest.lives
    for (let hit = 1; hit <= 3; hit++) {
      c.turn = 'heroes'; c.acted = []
      s.attack(priest.uid, 'rightHand', m.uid)
      expect(500 - m.lives, `удар ${hit}`).toBe(15 * hit)
      expect(priest.lives, `удар ${hit}`).toBe(lives - 2 * hit)
    }
    expect(has(priest, 'volshebnaya-klyuka')).toBe(0)
    expect(s.state.log.some((e) => e.text === 'Волшебная клюка теряет силу.')).toBe(true)
    expect(s.state.log.some((e) => /удар отнимает 2 жизни и у Брат Тук/.test(e.text))).toBe(true)
  })

  it('коробочка: напавший теряет 7 жизней без броска на попадание, пять раз; назад её не подобрать', () => {
    const { s, priest } = party()
    s.giveItem(priest.uid, 'weapon', 'korobochka')
    s.equipItem(priest.uid, entryOf(priest, 'korobochka').uid)
    expect(priest.equipment.ranged).toBeTruthy()
    const { c, m } = fight(s)
    m.defense = 99
    c.phase = 'ranged'
    for (let use = 1; use <= 5; use++) {
      c.turn = 'heroes'; c.acted = []
      s.attack(priest.uid, 'ranged', m.uid)
      expect(500 - m.lives, `понюшка ${use}`).toBe(7 * use)
    }
    expect(has(priest, 'korobochka')).toBe(0)
    // победа: израсходованное не возвращается
    for (const x of c.monsters) x.dead = true
    checkEnd(c, s.heroes)
    s.endCombat()
    expect(has(priest, 'korobochka')).toBe(0)
  })

  it('шишки: бросают как дротики — 1, 2 или 3 жизни, любой класс; брошенные не подбирают', () => {
    const { s, priest } = party()
    s.giveItem(priest.uid, 'weapon', 'shishki')
    const n = has(priest, 'shishki')
    s.equipItem(priest.uid, entryOf(priest, 'shishki').uid)
    expect(heroWeapons(priest, idx).find((w) => w.slot === 'ranged')).toMatchObject({ thrown: true, ranged: true, attacks: [1, 1, 2, 2, 3, 3] })
    const { c, m } = fight(s)
    m.defense = 1
    c.phase = 'ranged'
    s.attack(priest.uid, 'ranged', m.uid)
    expect([1, 2, 3]).toContain(500 - m.lives)
    expect(has(priest, 'shishki')).toBe(n - 1)
    for (const x of c.monsters) x.dead = true
    checkEnd(c, s.heroes)
    s.endCombat()
    expect(has(priest, 'shishki')).toBe(n - 1)
  })

  it('обычные дротики по-прежнему подбираются после победы', () => {
    const { s, mage } = party()
    const n = has(mage, 'drotik')
    const { c, m } = fight(s)
    m.defense = 1
    c.phase = 'ranged'
    s.attack(mage.uid, 'ranged', m.uid)
    expect(has(mage, 'drotik')).toBe(n - 1)
    for (const x of c.monsters) x.dead = true
    checkEnd(c, s.heroes)
    s.endCombat()
    expect(has(mage, 'drotik')).toBe(n)
  })
})
