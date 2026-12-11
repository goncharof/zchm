// Последствия книги, которые раньше были только текстом: пропажа оружия и доспехов, выход из локации и её гибель,
// монстр, идущий по следам; исправленные двойные награды (вычитка 2026-12-10, docs/DECISIONS.md).
import { describe, expect, it } from 'vitest'
import world from '@/data/world.json'
import { idx } from '@/data'
import type { WorldMap } from '@/types'
import * as inv from '@/engine/inventory'
import { GameSession, blankGame } from '@/game/session'
import { effectsLabel, findNode, openChoices, openNodes, paragraphTree } from '@/game/tree'

const W = world as unknown as WorldMap
const para = (loc: string, n: number) => idx.locationById.get(loc)!.paragraphs.find((p) => p.n === n)!
const nodeOf = (loc: string, n: number, id: string) => findNode(paragraphTree(para(loc, n)), id)!
function party(): GameSession {
  const s = new GameSession(blankGame(), W)
  s.quickStart()
  return s
}
const weapons = (s: GameSession, name: string) => s.state.heroes.find((h) => h.name === name)!.inventory.filter((x) => x.kind === 'weapon').map((x) => x.ref)

describe('пропажа оружия и доспехов', () => {
  it('Упокоище § 4: перерубили руку — оружие в руках героя разламывается', () => {
    const s = party()
    const konan = s.state.heroes.find((h) => h.name === 'Конан')!
    expect(weapons(s, 'Конан')).toContain('mech-korotkiy')
    expect(effectsLabel(nodeOf('upokoische', 4, 'b').effects)).toBe('оружие в руках ломается')
    const lines = s.bookEffects('upokoische:4:b', konan.uid)
    expect(lines.join(' ')).toMatch(/Конан: меч короткий ломается\./)
    expect(weapons(s, 'Конан')).not.toContain('mech-korotkiy')
    expect(konan.equipment.rightHand).toBeUndefined()
    // другие герои при своём, второй раз последствие не применяется
    expect(weapons(s, 'Бильбо')).toContain('mech-korotkiy')
    expect(() => s.bookEffects('upokoische:4:b', konan.uid)).toThrow(/уже применены/)
  })

  it('волшебное оружие (артефакт) не ломается: потерять артефакт нельзя', () => {
    const s = party()
    const konan = s.state.heroes.find((h) => h.name === 'Конан')!
    for (const x of konan.inventory.filter((e) => e.kind === 'weapon')) inv.removeFromInventory(konan, x.uid, x.qty)
    const sword = idx.data.artifacts.find((a) => a.kind === 'melee')!
    const e = inv.addToInventory(konan, 'artifact', String(sword.n))
    inv.equip(konan, e.uid, idx)
    expect(s.bookEffects('severnyy-fort:34:1', konan.uid).join(' ')).toMatch(/волшебное оружие цело/)
    expect(konan.inventory.some((x) => x.uid === e.uid)).toBe(true)
  })

  it('Мёртвый город § 14: могильник уносит лучшее оружие партии — одно, не стрелы и не дротики', () => {
    const s = party()
    const before = s.state.heroes.flatMap((h) => h.inventory.filter((x) => x.kind === 'weapon')).length
    const best = s.state.heroes.flatMap((h) => h.inventory.filter((x) => x.kind === 'weapon' && !['ammo', 'dart'].includes(idx.weapon(x.ref).group)))
      .sort((a, b) => idx.weapon(b.ref).price - idx.weapon(a.ref).price)[0]
    const lines = s.bookEffects('mertvyy-gorod:14:e')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(idx.weapon(best.ref).name)
    expect(s.state.heroes.flatMap((h) => h.inventory.filter((x) => x.kind === 'weapon')).length).toBe(before - 1)
    expect(s.state.heroes.some((h) => h.inventory.some((x) => x.uid === best.uid))).toBe(false)
  })

  it('Лихолесье § 6: гурру отдают самое дешёвое оружие; партии без оружия отдать нечего — вариант не проходит', () => {
    const s = party()
    const lines = s.bookEffects('liholese:6:b')
    expect(lines[0]).toMatch(/остаётся без оружия: (кинжал|палица|меч короткий)/)
    const bare = party()
    for (const h of bare.state.heroes) for (const x of h.inventory.filter((e) => e.kind === 'weapon')) inv.removeFromInventory(h, x.uid, x.qty)
    expect(() => bare.bookEffects('liholese:6:b')).toThrow(/Отдать нечего/)
    expect(bare.state.claimed ?? []).not.toContain('liholese:6:b:fx')
  })

  it('Упокоище § 26: не перерубили — все герои без доспехов и снаружи; артефакты и оружие при них', () => {
    const s = party()
    s.state.gmMode = true
    s.enterLocation('upokoische')
    s.placeIn(26)
    const konan = s.state.heroes.find((h) => h.name === 'Конан')!
    expect(konan.inventory.some((x) => x.kind === 'armor')).toBe(true)
    const lines = s.bookEffects('upokoische:26:2').join(' ')
    expect(lines).toMatch(/Конан остаётся без доспехов\./)
    expect(lines).toMatch(/Партия оказывается снаружи: Упокоище позади\./)
    expect(s.state.heroes.some((h) => h.inventory.some((x) => x.kind === 'armor'))).toBe(false)
    expect(weapons(s, 'Конан')).toContain('mech-korotkiy')
    expect(s.state.locationId).toBeNull()
    expect(s.state.room ?? null).toBeNull()
    // место цело: можно вернуться
    expect(() => s.enterLocation('upokoische')).not.toThrow()
  })
})

describe('выход из локации и её гибель', () => {
  it('Древние развалины § 41: рычаг топит остров — партия у Рунного моря, в развалины больше не войти', () => {
    const s = party()
    s.state.gmMode = true
    s.enterLocation('drevnie-razvaliny')
    s.placeIn(41)
    expect(effectsLabel(nodeOf('drevnie-razvaliny', 41, '1').effects)).toBe('этого места больше нет, партия оказывается у локации «Рунное море»')
    const lines = s.bookEffects('drevnie-razvaliny:41:1').join(' ')
    expect(lines).toMatch(/этого места больше нет\. Партия оказывается у локации «Рунное [Мм]оре»\./)
    expect(s.state.locationId).toBeNull()
    expect(W.nodes.find((n) => n.id === s.state.worldNodeId)?.locationId).toBe('runnoe-more')
    expect(s.state.seenNodes).toContain(s.state.worldNodeId)
    expect(s.state.ruined).toEqual(['drevnie-razvaliny'])
    expect(() => s.enterLocation('drevnie-razvaliny')).toThrow(/этого места больше нет/)
    expect(() => s.enterLocation('runnoe-more')).not.toThrow()
  })

  it('Крепость короля назгулов: § 26 — замок рушится; § 27 — просивший приходит в себя далеко от замка, замок цел', () => {
    const s = party()
    s.state.gmMode = true
    s.enterLocation('krepost-korolya-nazgulov')
    s.bookEffects('krepost-korolya-nazgulov:27:b')
    expect(s.state.locationId).toBeNull()
    expect(s.state.ruined ?? []).toEqual([])
    s.enterLocation('krepost-korolya-nazgulov')
    s.bookEffects('krepost-korolya-nazgulov:26:1')
    expect(s.state.ruined).toEqual(['krepost-korolya-nazgulov'])
    expect(() => s.enterLocation('krepost-korolya-nazgulov')).toThrow(/больше нет/)
  })

  it('король назгулов: после первого отказа ещё можно попросить или отказаться снова — одно из двух', () => {
    const t = paragraphTree(para('krepost-korolya-nazgulov', 27))
    const P = 'krepost-korolya-nazgulov:27'
    expect(openChoices(t, P).map((n) => n.id)).toEqual(['b', 'c'])
    expect(openChoices(t, P, [`${P}:c:open`]).map((n) => n.id)).toEqual(['f', 'd'])
    expect(openChoices(t, P, [`${P}:c:open`, `${P}:f:open`])).toEqual([])
    expect(openChoices(t, P, [`${P}:b:open`])).toEqual([])
  })
})

describe('монстр идёт по следам', () => {
  it('Лихолесье § 6: гурр вступает в первый же бой и только в него; игрокам о слежке не говорят', () => {
    const s = party()
    const node = nodeOf('liholese', 6, 'c')
    expect(effectsLabel(node.effects)).toBe('')
    expect(node.text.filter((x) => !x.gm).map((x) => x.t).join(' ')).toBe('бросается в кусты')
    const logBefore = s.state.log.length
    expect(s.bookEffects('liholese:6:c')).toEqual([])
    expect(s.state.log.length).toBe(logBefore)
    expect(s.state.stalkers).toEqual([{ monsterId: 'gurr', count: 1 }])
    s.startEncounter([{ monsterId: 'ork', count: 2 }])
    expect(s.state.combat!.monsters.map((m) => m.monsterId).sort()).toEqual(['gurr', 'ork', 'ork'])
    expect(s.state.stalkers).toBeUndefined()
    expect(s.state.log.at(-1)!.text + s.state.log.at(-2)!.text).toMatch(/шёл по следам партии/)
    s.abortCombat()
    s.startEncounter([{ monsterId: 'ork', count: 1 }])
    expect(s.state.combat!.monsters.map((m) => m.monsterId)).toEqual(['ork'])
  })
})

describe('двойные награды', () => {
  it('Древние развалины § 27: с рыцарем смерти загадку не отгадывают — половина сундука, а не сундук и половина', () => {
    const t = paragraphTree(para('drevnie-razvaliny', 27))
    const P = 'drevnie-razvaliny:27'
    expect(openChoices(t, P).map((n) => n.id)).toEqual(['b'])
    const knight = 'drevnie-razvaliny:26:b:open'
    expect(openNodes(t, P, [knight]).map((n) => n.id)).toEqual(['a', 'c'])
    expect(openChoices(t, P, [knight])).toEqual([])
  })

  it('Замок жрецов § 29: напасть на остальных можно там, где они живы, и столько, сколько их осталось', () => {
    const t = paragraphTree(para('zamok-zhretsov', 29))
    const P = 'zamok-zhretsov:29'
    // до броска выбора нет: драконид бежит к партии сам
    expect(openChoices(t, P)).toEqual([])
    const count = (marks: string[]) => openChoices(t, P, marks).map((n) => n.hints?.monsterCounts?.drakonid)
    expect(count([`${P}:a:roll=3`])).toEqual([9])
    expect(count([`${P}:a:roll=5`])).toEqual([10])
    expect(count([`${P}:a:roll=1`, `${P}:r1:won`, `${P}:w:roll=2`])).toEqual([9])
    // все бросились и убиты — свитки получены, нападать больше не на кого
    const all = [`${P}:a:roll=1`, `${P}:r1:won`, `${P}:w:roll=5`, `${P}:w2:won`]
    expect(openChoices(t, P, all)).toEqual([])
    expect(openNodes(t, P, all).filter((n) => n.hints?.scrolls).map((n) => n.id)).toEqual(['w3'])
  })

  it('Северный форт § 34: меч либо волшебный, либо нет — вторую ветку после первой не выбрать', () => {
    const t = paragraphTree(para('severnyy-fort', 34))
    const P = 'severnyy-fort:34'
    expect(openChoices(t, P).map((n) => n.id)).toEqual(['1', '2'])
    expect(openChoices(t, P, [`${P}:1:open`])).toEqual([])
    expect(openChoices(t, P, [`${P}:2:open`])).toEqual([])
  })
})

describe('попутчик-вор', () => {
  const pay = (s: GameSession) => s.bookEffects('zamok-zhretsov:8:b', s.state.heroes[0].uid)

  it('Замок жрецов § 8: заплатили за совет — человек идёт с партией; о краже игрокам не говорят', () => {
    const s = party()
    const node = nodeOf('zamok-zhretsov', 8, 'b')
    expect(effectsLabel(node.effects)).toBe('−5 монет, спутник: Человек на 3 боя')
    expect(node.text.find((t) => /убегает, украв 20 монет/.test(t.t))?.gm).toBe(true)
    const lines = pay(s)
    expect(lines.join(' ')).toMatch(/К партии присоединяется Человек/)
    expect(lines.join(' ')).not.toMatch(/укра|ноч/i)
    expect(s.state.companions).toMatchObject([{ monsterId: 'chelovek', steals: 20 }])
  })

  it('в первую же ночь — отдых в трактире — убегает, украв 20 монет: берёт у тех, у кого больше', () => {
    const s = party()
    pay(s)
    const [a, b] = s.state.heroes
    a.money = 12
    b.money = 15
    for (const h of s.state.heroes.slice(2)) h.money = 0
    s.restAll(1)
    expect(s.state.companions).toEqual([])
    // сутки отдыха — по 2 монеты с тех, у кого они есть; вор берёт 13 у второго и 7 у первого
    expect([a.money, b.money]).toEqual([3, 0])
    expect(s.state.log.some((e) => e.text === 'Ночью Человек убегает, украв 20 монет.')).toBe(true)
  })

  it('ночь в пути считается; у нищей партии красть нечего — он просто уходит', () => {
    const s = party()
    pay(s)
    for (const h of s.state.heroes) h.money = 0
    const next = s.world!.edges.find((e) => e.from === s.state.worldNodeId || e.to === s.state.worldNodeId)!
    s.travelTo(next.from === s.state.worldNodeId ? next.to : next.from)
    expect(s.state.companions).toEqual([])
    expect(s.state.log.some((e) => e.text === 'Ночью Человек убегает.')).toBe(true)
  })

  it('обычный спутник ночью никуда не уходит', () => {
    const s = party()
    s.addCompanion('ork', 2)
    s.restAll(1)
    expect(s.state.companions).toHaveLength(1)
  })
})
