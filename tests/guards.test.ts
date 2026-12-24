// Кто стоит на пути и чем кончается проигранный бой (ХАУСРУЛЫ — docs/RULES.md, п. 26–27; нашёл прогон кампании ботом,
// tools/qa/campaign.ts): мимо напавших вглубь не пройти, пока бой не выигран; полегли все — партия гибнет, сбежал хоть
// один — он выносит лежащих без сознания.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import world from '@/data/world.json'
import { idx } from '@/data'
import type { WorldMap } from '@/types'
import { seededRng, setRng } from '@/engine/dice'
import { changeLives } from '@/engine/character'
import { checkEnd, type EncounterSpec } from '@/engine/combat'
import type { Buff } from '@/engine/model'
import { allNodes, guards, paragraphTree, parentOf } from '@/game/tree'
import { GameSession, blankGame } from '@/game/session'
import { reminders } from '@/game/referee'
import { Room } from '../server/rooms'
import { ScriptedGm } from '../server/gm/script'
import type { GmContext } from '../server/gm/types'
import { enablePlans } from './plans-on'

const W = world as unknown as WorldMap
const CASTLE = 'zamok-chernogo-maga'
const ORCS: EncounterSpec[] = [{ monsterId: 'ork', count: 5 }]

beforeEach(() => { enablePlans(); setRng(seededRng(7)) })
afterEach(() => { idx.planById.clear(); setRng(seededRng(1)) })

/** Партия в Замке Чёрного мага, в помещении n; помещения до него пройдены */
function inCastle(n = 1, s = new GameSession(blankGame(), W)): GameSession {
  s.quickStart()
  s.state.worldNodeId = CASTLE
  s.enterLocation(CASTLE)
  for (let i = 1; i < n; i++) s.markVisited(CASTLE, i)
  s.placeIn(n)
  return s
}
function fight(s: GameSession, place: string | undefined, specs: EncounterSpec[], end: 'win' | 'flee'): void {
  s.startEncounter(specs, undefined, place)
  const c = s.combat!
  if (end === 'win') for (const m of c.monsters) m.dead = true
  else c.escaped = s.heroes.map((h) => h.uid)
  checkEnd(c, s.heroes)
  s.endCombat()
}
const ward = (kind: 'invisible' | 'undead'): Buff => ({ source: 'чары', stat: 'ward', amount: 0, rounds: 3, ward: kind })

describe('кто стоит на пути', () => {
  it('орки у ворот замка «прогоняют из замка»: пока бой не выигран, вглубь не пройти', () => {
    const s = inCastle()
    expect(s.guardsHere()).toEqual([{ id: 'ork', count: 5 }])
    expect(() => s.moveTo(2)).toThrow(/Дальше не пройти: на пути Орк ×5/)
    expect(s.state.room).toBe(1)
    // бегство дороги не открывает
    s.bookMark(`${CASTLE}:1:b`, 'open')
    fight(s, `${CASTLE}:1:b`, ORCS, 'flee')
    expect(s.state.claimed).toContain(`${CASTLE}:1:b:fled`)
    expect(() => s.moveTo(2)).toThrow(/Дальше не пройти/)
    // победа — открывает
    fight(s, `${CASTLE}:1:b`, ORCS, 'win')
    expect(s.guardsHere()).toEqual([])
    s.moveTo(2)
    expect(s.state.room).toBe(2)
  })

  it('напавший закрывает путь вглубь, но не назад и не наружу', () => {
    const s = inCastle(6)
    // § 6: «Смерть замахивается ржавой косой и устремляется к вам» — нападение без выбора
    expect(s.guardsHere().map((g) => g.id)).toEqual(['smert'])
    expect(s.roomBlocked(7)).toMatch(/на пути Смерть/)
    expect(s.roomBlocked(5)).toBeNull()
    s.moveTo(5)
    expect(s.state.room).toBe(5)
    s.moveTo(6)
    s.leaveLocation()
    expect(s.state.locationId).toBeNull()
  })

  it('нападение за выбором закрывает путь, только когда вариант выбран; пометка bars: false запрет снимает', () => {
    const gold = idx.locationById.get('zolotoy-gorod')!
    // этап с нападением, до которого надо дойти выбором: до выбора стража нет
    const found = gold.paragraphs.flatMap((p) => allNodes(paragraphTree(p)).filter((n) => n.on === 'choice' && n.hints?.attack && n.bars === undefined).map((n) => ({ p, n })))[0]
    expect(found).toBeTruthy()
    const P = `zolotoy-gorod:${found.p.n}`
    const tree = paragraphTree(found.p)
    expect(guards(tree, P, []).map((g) => g.id)).not.toContain(found.n.id)
    // выбран сам вариант и всё, что к нему ведёт
    const path: string[] = []
    for (let x: typeof found.n | undefined = found.n; x; x = parentOf(tree, x.id)) if (x.on === 'choice') path.push(`${P}:${x.id}:open`)
    expect(guards(tree, P, path).map((g) => g.id)).toContain(found.n.id)
    expect(guards(tree, P, [...path, `${P}:${found.n.id}:won`]).map((g) => g.id)).not.toContain(found.n.id)
    // замок, § 3: урук-хайи обрушиваются сверху, а узник кричит «бегите наверх» — мимо них бежать можно
    const s = inCastle(3)
    s.bookMark(`${CASTLE}:3:b`, 'open')
    expect(s.guardsHere()).toEqual([])
    expect(s.roomBlocked(4)).toBeNull()
  })

  it('под «Невидимостью» партия проходит мимо стража, и чары рассеиваются', () => {
    const s = inCastle()
    for (const h of s.heroes) h.buffs.push(ward('invisible'))
    expect(s.guardsHere()).toEqual([])
    s.moveTo(2)
    expect(s.state.room).toBe(2)
    expect(s.heroes.some((h) => h.buffs.some((b) => b.ward === 'invisible'))).toBe(false)
    expect(s.state.log.at(-1)?.text).toMatch(/проскальзывает мимо незамеченной/)
    // следующего стража — назгула — без новых чар уже не миновать
    expect(() => s.moveTo(3)).toThrow(/на пути Назгул/)
  })

  it('невидим не каждый — партию замечают; «Отворот мертвецов» отводит глаза только мертвецам', () => {
    const s = inCastle()
    s.heroes[0].buffs.push(ward('invisible'))
    expect(s.roomBlocked(2)).toMatch(/Дальше не пройти/)
    for (const h of s.heroes) h.buffs = [ward('undead')]
    expect(s.roomBlocked(2)).toMatch(/Дальше не пройти/)
    const d = inCastle(6)
    for (const h of d.heroes) h.buffs = [ward('undead')]
    expect(d.roomBlocked(7)).toBeNull()
  })

  it('в «Режиме ведущего» и без размеченного плана запрета нет', () => {
    const s = inCastle()
    s.toggleGm()
    expect(s.roomBlocked(2)).toBeNull()
    s.toggleGm()
    idx.planById.clear()
    expect(s.roomBlocked(2)).toBeNull()
  })

  it('сценарный ведущий не пускает дальше и называет причину', () => {
    const quiet: GmContext = { stateChanged() {}, roomChanged() {}, chat: (room, m) => room.addChat(m), updateChat() {}, delta() {}, done() {}, notice() {}, persist() {}, voting: () => false, vote() {} }
    const room = new Room('TEST', 'script', blankGame(), W)
    inCastle(1, room.session())
    const player = room.addPlayer('Игрок', true)
    const gm = new ScriptedGm(quiet)
    gm.presentParagraph(room, CASTLE, 1, player.id)
    gm.goRoom(room, 2, player.id)
    expect(room.state.room).toBe(1)
    expect(room.chat.filter((m) => m.from === 'gm').at(-1)!.text).toMatch(/Дальше не пройти: на пути Орк ×5/)
  })
})

describe('поражение в бою', () => {
  const start = () => { const s = new GameSession(blankGame(), W); s.quickStart(); return s }
  const down = (s: GameSession, skip = 0) => { for (const h of s.heroes.slice(skip)) changeLives(h, -h.lives) }
  const lose = (s: GameSession, place?: string) => {
    s.startEncounter([{ monsterId: 'ork', count: 3 }], undefined, place)
    return s.combat!
  }

  it('полегли все и никто не ушёл — партия гибнет', () => {
    const s = start()
    const c = lose(s)
    down(s)
    checkEnd(c, s.heroes)
    expect(c.finished).toBe('defeat')
    s.endCombat()
    expect(s.heroes.every((h) => h.status.dead)).toBe(true)
    expect(s.state.log.at(-1)).toMatchObject({ kind: 'death' })
    expect(s.state.log.at(-1)!.text).toMatch(/помочь павшим некому/)
  })

  it('сбежал хоть один — он выносит тех, кто без сознания', () => {
    const s = start()
    const c = lose(s)
    c.escaped.push(s.heroes[0].uid)
    down(s, 1)
    checkEnd(c, s.heroes)
    expect(c.finished).toBe('defeat')
    s.endCombat()
    expect(s.heroes.map((h) => !!h.status.dead)).toEqual([false, false, false, false])
    expect(s.heroes.slice(1).every((h) => h.status.unconscious)).toBe(true)
    expect(s.state.log.at(-1)!.text).toMatch(/Конан: уносит с поля боя тех, кто без сознания, — Мерлин, Брат Тук, Бильбо/)
  })

  it('исход «проиграли» в книге: судьбу партии решает она', () => {
    const loc = idx.locationById.get('liholese')!
    const p = loc.paragraphs.find((x) => x.n === 36)!
    const tree = paragraphTree(p)
    const outcome = allNodes(tree).find((n) => n.on === 'lose')!
    const s = start()
    const c = lose(s, `liholese:36:${parentOf(tree, outcome.id)!.id}`)
    down(s)
    checkEnd(c, s.heroes)
    s.endCombat()
    expect(s.heroes.some((h) => h.status.dead)).toBe(false)
    expect(s.state.claimed).toContain(`liholese:36:${parentOf(tree, outcome.id)!.id}:lost`)
  })

  it('ведущий за столом решает сам: в «Режиме ведущего» и в комнате с живым или ИИ-ведущим движок никого не добивает', () => {
    const solo = start()
    solo.toggleGm()
    const c = lose(solo)
    down(solo)
    checkEnd(c, solo.heroes)
    solo.endCombat()
    expect(solo.heroes.some((h) => h.status.dead)).toBe(false)
    for (const [gm, dies] of [['human', false], ['ai', false], ['script', true]] as const) {
      const room = new Room('TEST', gm, blankGame(), W)
      room.session().quickStart()
      const rc = lose(room.session())
      down(room.session())
      checkEnd(rc, room.state.heroes)
      room.session().endCombat()
      expect(room.state.heroes.every((h) => !!h.status.dead), gm).toBe(dies)
    }
  })

  it('погибшая партия никуда не идёт, не отдыхает и не пополняется — игра окончена', () => {
    const s = start()
    s.enterLocation('zolotoy-gorod')
    s.moveTo(40)
    const c = lose(s)
    down(s)
    checkEnd(c, s.heroes)
    s.endCombat()
    expect(s.heroes.every((h) => h.status.dead)).toBe(true)
    for (const act of [() => s.moveTo(41), () => s.restAll(1), () => s.addHero('Новичок', 'warrior'), () => { s.leaveLocation(); s.travelTo('severnyy-fort') }, () => s.enterLocation('zolotoy-gorod')]) expect(act).toThrow(/Партия погибла/)
    // напоминание одно — не «заменить героя» на каждого павшего
    expect(reminders(s.state)).toEqual(['Партия погибла: в живых не осталось никого. Начните новую партию или загрузите сохранение.'])
    // ведущий в «Режиме ведущего» решает сам
    s.toggleGm()
    s.enterLocation('zolotoy-gorod')
    expect(s.state.locationId).toBe('zolotoy-gorod')
  })

  it('пока жив хоть один герой, павшего можно заменить и идти дальше', () => {
    const s = start()
    for (const h of s.heroes.slice(1)) h.status.dead = true
    expect(reminders(s.state).filter((r) => /заменить героя/.test(r))).toHaveLength(3)
    s.removeHero(s.heroes[1].uid)
    s.addHero('Новичок', 'mage')
    s.enterLocation('zolotoy-gorod')
    s.moveTo(40)
    expect(s.state.room).toBe(40)
  })
})

describe('настройки игры: оба правила стол может выключить', () => {
  it('«Мимо напавших не пройти» выключена — стражи нет, чары не тратятся; план локации действует как прежде', () => {
    const s = inCastle()
    expect(() => s.moveTo(2)).toThrow(/Дальше не пройти/)
    s.setRule('guardsBar', false)
    expect(s.guardsHere()).toEqual([])
    expect(s.roomBlocked(2)).toBeNull()
    // не по соседству — по-прежнему нельзя: настройка снимает стражу, а не стены
    expect(s.roomBlocked(7)).toBeTruthy()
    expect(s.roomBlocked(7)).not.toMatch(/на пути/)
    for (const h of s.heroes) h.buffs.push(ward('invisible'))
    s.moveTo(2)
    expect(s.state.room).toBe(2)
    // проскальзывать было не мимо кого — «Невидимость» цела
    expect(s.heroes.every((h) => h.buffs.some((b) => b.ward === 'invisible'))).toBe(true)
    expect(s.state.log.some((e) => /проскальзывает мимо незамеченной/.test(e.text))).toBe(false)
    // правило вернули — назгул снова на пути
    for (const h of s.heroes) h.buffs = []
    s.setRule('guardsBar', true)
    expect(s.roomBlocked(3)).toMatch(/на пути Назгул/)
  })

  it('«Мимо напавших не пройти» выключена — бегство из боя дорогу открывает, и сценарный ведущий пускает дальше', () => {
    const quiet: GmContext = { stateChanged() {}, roomChanged() {}, chat: (room, m) => room.addChat(m), updateChat() {}, delta() {}, done() {}, notice() {}, persist() {}, voting: () => false, vote() {} }
    const room = new Room('TEST', 'script', blankGame(), W)
    const s = inCastle(1, room.session())
    s.setRule('guardsBar', false)
    s.bookMark(`${CASTLE}:1:b`, 'open')
    fight(s, `${CASTLE}:1:b`, ORCS, 'flee')
    const player = room.addPlayer('Игрок', true)
    const gm = new ScriptedGm(quiet)
    gm.presentParagraph(room, CASTLE, 1, player.id)
    gm.goRoom(room, 2, player.id)
    expect(room.state.room).toBe(2)
  })

  it('«Проигранный бой губит партию» выключена — павших не добивают, отдых ставит их на ноги', () => {
    const s = new GameSession(blankGame(), W)
    s.quickStart()
    s.setRule('defeatKills', false)
    s.startEncounter([{ monsterId: 'ork', count: 3 }])
    const c = s.combat!
    for (const h of s.heroes) changeLives(h, -h.lives)
    checkEnd(c, s.heroes)
    expect(c.finished).toBe('defeat')
    s.endCombat()
    expect(s.heroes.some((h) => h.status.dead)).toBe(false)
    expect(s.heroes.every((h) => h.status.unconscious)).toBe(true)
    expect(s.state.log.at(-1)!.text).toBe('Поле боя осталось за врагом: Конан, Мерлин, Брат Тук, Бильбо — без сознания. На ноги их поставят лечение или отдых в трактире.')
    expect(s.state.log.at(-1)!.kind).not.toBe('death')
    expect(reminders(s.state).some((r) => /Партия погибла/.test(r))).toBe(false)
    // сутки в трактире — 2 монеты с героя
    for (const h of s.heroes) h.money = 10
    s.restAll(1)
    expect(s.heroes.every((h) => !h.status.unconscious && h.lives > 0)).toBe(true)
  })

  it('«Проигранный бой губит партию» выключена — сбежавший по-прежнему выносит лежащих, а сценарный ведущий никого не добивает', () => {
    const s = new GameSession(blankGame(), W)
    s.quickStart()
    s.setRule('defeatKills', false)
    s.startEncounter([{ monsterId: 'ork', count: 3 }])
    s.combat!.escaped.push(s.heroes[0].uid)
    for (const h of s.heroes.slice(1)) changeLives(h, -h.lives)
    checkEnd(s.combat!, s.heroes)
    s.endCombat()
    expect(s.state.log.at(-1)!.text).toMatch(/Конан: уносит с поля боя тех, кто без сознания/)
    const room = new Room('TEST', 'script', blankGame(), W)
    room.session().quickStart()
    room.session().setRule('defeatKills', false)
    room.session().startEncounter([{ monsterId: 'ork', count: 3 }])
    for (const h of room.state.heroes) changeLives(h, -h.lives)
    checkEnd(room.state.combat!, room.state.heroes)
    room.session().endCombat()
    expect(room.state.heroes.some((h) => !!h.status.dead)).toBe(false)
  })
})
