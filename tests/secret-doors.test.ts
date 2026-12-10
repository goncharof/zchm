// Потайные двери на планах локаций: партия не видит их, пока не найдёт (Инструкция, стр. 10 и 15–16; ХАУСРУЛЫ — docs/RULES.md).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import world from '@/data/world.json'
import { gameData, idx } from '@/data'
import type { LocationPlan, WorldMap } from '@/types'
import { seededRng, setRng } from '@/engine/dice'
import { SECRET_HINT, describeExits, lookAround, roomOf, secretKey, secretsIn, whyBlocked } from '@/engine/plans'
import { XP_TRAP_FOUND } from '@/engine/rules'
import { GameSession, blankGame } from '@/game/session'
import { NetClient } from '@/net/client'
import { createGameServer, type GameServer } from '../server/app'
import { snapshot } from '../server/gm/prompt'
import { paragraphPayload } from '../server/gm/tools'
import { buildPlan } from '../tools/build_plans'
import { enablePlans } from './plans-on'

const W = world as unknown as WorldMap
const GOLD = 'zolotoy-gorod'

/** План Золотого города, где дверь башни 40–34 сделана потайной: настоящие потайные двери зависят от разметки планов */
function withSecret(): LocationPlan {
  const plan = structuredClone(gameData.plans!.find((p) => p.id === GOLD)!)
  for (const [a, b] of [[40, 34], [34, 40]]) roomOf(plan, a)!.exits.find((e) => e.to === b)!.secret = true
  return plan
}

beforeEach(() => { enablePlans(); idx.planById.set(GOLD, withSecret()) })
let servers: GameServer[] = []
let clients: NetClient[] = []
afterEach(async () => {
  for (const c of clients) c.close()
  for (const s of servers) await s.close()
  servers = []; clients = []
  idx.planById.clear(); setRng(seededRng(1))
})

function atStreet(keep?: (classId: string) => boolean): GameSession {
  const s = new GameSession(blankGame(GOLD), W)
  s.quickStart()
  if (keep) for (const h of [...s.state.heroes]) if (!keep(h.classId)) s.removeHero(h.uid)
  s.enterLocation(GOLD)
  s.moveTo(40)
  return s
}

describe('потайная дверь на плане', () => {
  it('сборка плана: проход «потайная дверь» помечен с обеих сторон', () => {
    const { plan, errors } = buildPlan({
      id: GOLD, entrances: [{ to: 40, via: 'ворота', heading: 'N' }],
      rooms: Object.fromEntries(idx.locationById.get(GOLD)!.paragraphs.map((p) => [String(p.n), { at: [100 + p.n * 10, 100], kind: 'комната' }])),
      links: idx.locationById.get(GOLD)!.paragraphs.filter((p) => p.n > 1).map((p) => ({ a: p.n - 1, b: p.n, via: p.n === 5 ? 'потайная дверь' : 'дверь' })),
    } as Parameters<typeof buildPlan>[0])
    expect(errors).toEqual([])
    expect(roomOf(plan, 4)!.exits.find((e) => e.to === 5)).toMatchObject({ secret: true })
    expect(roomOf(plan, 5)!.exits.find((e) => e.to === 4)).toMatchObject({ secret: true })
    expect(roomOf(plan, 5)!.exits.find((e) => e.to === 6)!.secret).toBeUndefined()
  })

  it('ненайденная дверь — не выход: её нет в подсказке, и пройти ею нельзя', () => {
    const plan = idx.planById.get(GOLD)!
    expect(lookAround(plan, 40, 'N', [40]).some((e) => e.to === 34)).toBe(false)
    // у ворот две башни: дверь второй (§ 13) видна, потайная (§ 34) — нет
    expect(describeExits(lookAround(plan, 40, 'N', [40])).match(/башн/g)).toHaveLength(1)
    expect(describeExits(lookAround(plan, 40, 'N', [40], [secretKey(GOLD, 40, 34)])).match(/башн/g)).toHaveLength(2)
    expect(secretsIn(plan, 40).map((e) => e.to)).toEqual([34])
    expect(whyBlocked(plan, { room: 40, visited: [40] }, 34)).toMatch(/прохода нет/)
    const found = [secretKey(GOLD, 34, 40)]
    expect(lookAround(plan, 40, 'N', [40], found).some((e) => e.to === 34)).toBe(true)
    expect(secretsIn(plan, 40, found)).toEqual([])
    expect(whyBlocked(plan, { room: 40, visited: [40], found }, 34)).toBeNull()
    // с той стороны дверь та же
    expect(lookAround(plan, 34, 'W', [34], found).some((e) => e.to === 40)).toBe(true)
    expect(SECRET_HINT).toMatch(/кладка одной из стен/)
  })
})

describe('осмотреть стену', () => {
  it('вор находит дверь без броска и получает 400 очков — один раз', () => {
    const s = atStreet()
    const thief = s.state.heroes.find((h) => h.classId === 'thief')!
    const xp = thief.xp
    expect(() => s.moveTo(34)).toThrow(/прохода нет/)
    expect(s.searchRoom()).toEqual({ found: [34], by: thief.name })
    expect(thief.xp).toBe(xp + XP_TRAP_FOUND)
    s.moveTo(34)
    expect(s.state.room).toBe(34)
    // дверь найдена — второй раз искать нечего, опыта нет
    s.moveTo(40)
    expect(s.searchRoom().found).toEqual([])
    expect(thief.xp).toBe(xp + XP_TRAP_FOUND)
  })

  it('без вора дверь находит маг — без опыта', () => {
    const s = atStreet((c) => c !== 'thief')
    const mage = s.state.heroes.find((h) => h.classId === 'mage')!
    const xp = mage.xp
    expect(s.searchRoom()).toEqual({ found: [34], by: mage.name })
    expect(mage.xp).toBe(xp)
  })

  it('вор без сознания не ищет: дверь находит маг, опыта вору нет', () => {
    const s = atStreet()
    const thief = s.state.heroes.find((h) => h.classId === 'thief')!
    thief.status.unconscious = true
    const xp = thief.xp
    expect(s.searchRoom().by).toBe(s.state.heroes.find((h) => h.classId === 'mage')!.name)
    expect(thief.xp).toBe(xp)
  })

  it('без вора и мага — проверка удачи 12; неудача закрывает поиск до нового прихода в локацию', () => {
    const s = atStreet((c) => c === 'warrior' || c === 'priest')
    const hero = s.state.heroes[0]
    setRng(() => 0) // к18 = 1
    expect(s.searchRoom(hero.uid)).toEqual({ found: [] })
    expect(s.state.searched).toContain(`${GOLD}:40`)
    expect(() => s.searchRoom(hero.uid)).toThrow(/уже осмотрели/)
    expect(() => s.moveTo(34)).toThrow(/прохода нет/)
    // пришли снова — можно осмотреть заново
    s.leaveLocation()
    s.enterLocation(GOLD)
    s.moveTo(40)
    setRng(() => 0.999) // к18 = 18
    expect(s.searchRoom(hero.uid)).toEqual({ found: [34], by: hero.name })
    s.moveTo(34)
    expect(s.state.room).toBe(34)
  })

  it('в помещении без потайной двери — «ничего необычного», и второй раз не ищут', () => {
    const s = atStreet()
    s.moveTo(29)
    expect(s.searchRoom()).toEqual({ found: [] })
    expect(() => s.searchRoom()).toThrow(/уже осмотрели/)
  })

  it('у входа в локацию и в бою стены не осматривают', () => {
    const s = new GameSession(blankGame(GOLD), W)
    s.quickStart()
    s.enterLocation(GOLD)
    expect(() => s.searchRoom()).toThrow(/в помещении/)
    s.moveTo(40)
    s.startEncounter([{ monsterId: idx.data.bestiary.find((m) => !m.special)!.id, count: 1 }])
    expect(() => s.searchRoom()).toThrow()
    expect(s.state.secrets ?? []).toEqual([])
  })

  it('ведущий провёл партию потайной дверью — дальше она обычный выход', () => {
    const s = atStreet()
    s.placeIn(34)
    expect(s.state.secrets).toEqual([secretKey(GOLD, 34, 40)])
    expect(lookAround(idx.planById.get(GOLD)!, 34, s.state.heading, s.state.visited[GOLD], s.state.secrets).some((e) => e.to === 40)).toBe(true)
  })
})

describe('ИИ-ведущий и потайная дверь', () => {
  async function table() {
    const s = await createGameServer({ port: 0, staticDir: null, world: W }); servers.push(s)
    const c = new NetClient(s.url); clients.push(c)
    const j = await c.create('Иван', 'script')
    await c.call('quickStart', [])
    await c.call('enterLocation', [GOLD])
    const room = (await s.store.get(j.code))!
    room.session().placeIn(40)
    return room
  }

  it('в снимке дверь — тайное; помещение, названное игроком, сервер за ней не открывает', async () => {
    const room = await table()
    expect(snapshot(room)).toMatch(/Тайное: за стеной потайная дверь \(§ 34\)\. Игрокам о ней не говори/)
    expect(snapshot(room)).not.toMatch(/дверь башни \(§ 34/)
    expect(() => paragraphPayload(room, GOLD, 34)).toThrow(/Из помещения 40 туда прохода нет/)
    expect(room.state.secrets ?? []).toEqual([])
  })

  it('ведущий открывает помещение за дверью — партия осматривает стену по правилу: вор находит', async () => {
    const room = await table()
    const thief = room.state.heroes.find((h) => h.classId === 'thief')!
    const xp = thief.xp
    expect(JSON.parse(paragraphPayload(room, GOLD, 34, true))).toMatchObject({ параграф: 34 })
    expect(room.state.secrets).toEqual([secretKey(GOLD, 34, 40)])
    expect(thief.xp).toBe(xp + XP_TRAP_FOUND)
    expect(snapshot(room)).not.toMatch(/Тайное/)
  })

  it('без вора и мага при неудаче ведущий получает отказ, второй раз стену не осматривают', async () => {
    const room = await table()
    for (const h of [...room.state.heroes]) if (h.classId === 'thief' || h.classId === 'mage') room.session().removeHero(h.uid)
    setRng(() => 0)
    expect(() => paragraphPayload(room, GOLD, 34, true)).toThrow(/потайной двери не нашла: прохода нет/)
    expect(() => paragraphPayload(room, GOLD, 34, true)).toThrow(/уже осмотрели/)
    expect(snapshot(room)).toMatch(/стену уже осматривали и ничего не нашли/)
  })
})
