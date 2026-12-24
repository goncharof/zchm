// Сценарный ведущий и свободные реплики: набор обычных фраз игроков → вид ответа. Набор собран с настоящего прогона
// 2026-12-09 (из 34 реплик ведущий тогда по делу ответил на 8) и растёт по мере игры: новая фраза — новая строка.
// Планы локаций включены — как в настоящей игре.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import world from '@/data/world.json'
import type { WorldMap } from '@/types'
import type { GameState } from '@/engine/model'
import { NetClient } from '@/net/client'
import type { ChatMessage, RoomView } from '@/net/protocol'
import { seededRng, setRng } from '@/engine/dice'
import { gameData, idx } from '@/data'
import { SECRET_HINT, roomOf } from '@/engine/plans'
import { createGameServer, type GameServer } from '../server/app'
import { RECAP_AFTER_MS } from '../server/gm/script'
import { enterFlavor, bestiaryLine } from '../server/gm/flavor'
import { LEAVE, LOOK, ONWARD, REST, RETREAT, ROUTES, SEARCH, SHOP, SMALLTALK, WAIT, YESNO, monsterNamed, placesNamed, stateAnswer } from '../server/gm/talk'
import { intentKinds, matchChoice } from '../server/gm/match'
import { fightClauses, fightIntent, like, type FightIntent } from '../server/gm/fight'
import type { ScriptAction } from '../server/rooms'
import { blankGame } from '@/game/session'
import { enablePlans } from './plans-on'

beforeAll(enablePlans)
const W = world as unknown as WorldMap
let servers: GameServer[] = []
let clients: NetClient[] = []
afterEach(async () => {
  for (const c of clients) c.close()
  for (const s of servers) await s.close()
  servers = []; clients = []
  setRng(seededRng(1))
})
const wait = (ms = 15) => new Promise((r) => setTimeout(r, ms))
async function until(fn: () => boolean, ms = 3000) {
  const t = Date.now()
  while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await wait() }
}
const fast: [number, number] = [100_000, 100_000]
function client(s: GameServer) {
  const c = new NetClient(s.url); clients.push(c)
  let state: GameState | null = null
  let room: RoomView | null = null
  const chat: ChatMessage[] = []
  c.onState((x) => { state = x })
  c.onRoom((x) => { room = x })
  c.onChat((m) => chat.push(m))
  c.onChatUpdate((m) => { const i = chat.findIndex((x) => x.id === m.id); if (i >= 0) chat[i] = m })
  return { c, chat, get state() { return state! }, get room() { return room! } }
}

/** Один игрок за столом сценарного ведущего; say — реплика и всё, что ведущий на неё ответил */
async function table(opts: { voteMs?: number } = {}) {
  // к6 дней пути — всегда 6: встреч в дороге нет, прогон не зависит от кубика
  setRng(() => 0.99)
  const s = await createGameServer({ port: 0, staticDir: null, world: W, limits: { chat: fast, cmd: fast, choose: fast, toGm: fast, room: fast }, ...opts }); servers.push(s)
  const me = client(s)
  const j = await me.c.create('Иван', 'script')
  await me.c.call('quickStart', [])
  await s.gm.idle()
  const settle = async () => { await s.gm.idle(); await wait(30); await s.gm.idle() }
  const gm = () => me.chat.filter((m) => m.from === 'gm')
  async function say(text: string): Promise<ChatMessage[]> {
    const from = gm().length
    await me.c.chat(text, true)
    await settle()
    return gm().slice(from)
  }
  async function call(name: string, args: unknown[]): Promise<ChatMessage[]> {
    const from = gm().length
    await me.c.call(name as never, args as never)
    await settle()
    return gm().slice(from)
  }
  const room = async () => (await s.store.get(j.code))!
  return { s, j, me, say, call, gm, room, settle }
}
const FALLBACK = /в книге такого действия нет/
const text = (ms: ChatMessage[]) => ms.map((m) => m.text).join('\n')
const labels = (ms: ChatMessage[]) => ms.flatMap((m) => m.choices?.map((c) => c.label) ?? [])

describe('сценарный ведущий: потайная дверь', () => {
  it('намекает на стену при входе, «осматриваем стену» находит дверь, выход появляется', async () => {
    // дверь башни 40–34 в Золотом городе сделана потайной: настоящие потайные двери зависят от разметки планов
    const plan = structuredClone(gameData.plans!.find((p) => p.id === 'zolotoy-gorod')!)
    for (const [a, b] of [[40, 34], [34, 40]]) roomOf(plan, a)!.exits.find((e) => e.to === b)!.secret = true
    idx.planById.set(plan.id, plan)
    try {
      const g = await table()
      await g.say('заходим в город')
      const street = await g.say('идём вперёд')
      expect((await g.room()).state.room).toBe(40)
      expect(text(street)).toContain(SECRET_HINT)
      expect(labels(street)).toContain('🔎 Осмотреть стену')
      // у ворот две башни: видна дверь только одной
      expect(labels(street).filter((l) => l.includes('дверь башни'))).toHaveLength(1)
      // «осматриваемся» — сцена заново, а не поиск
      expect((await g.room()).state.secrets ?? []).toEqual([])
      const found = await g.say('осматриваем стену')
      expect(text(found)).toMatch(/Бильбо находит потайную дверь\./)
      expect(labels(found).filter((l) => l.includes('дверь башни'))).toHaveLength(2)
      expect((await g.room()).state.secrets).toEqual(['zolotoy-gorod:34-40'])
      // найдено — ни намёка, ни кнопки
      const again = await g.say('осматриваемся')
      expect(text(again)).not.toContain(SECRET_HINT)
      expect(labels(again)).not.toContain('🔎 Осмотреть стену')
      expect(text(await g.say('ищем потайную дверь'))).toBe('Стены осмотрены: ничего необычного.')
    } finally { enablePlans() }
  })

  it('слова поиска: стена и потайная дверь — поиск, «осматриваемся» — нет', () => {
    for (const yes of ['осматриваем стену', 'осмотреть стены', 'ищем потайную дверь', 'простукиваем стены', 'обыщем эту странную стену', 'проверим кладку', 'нет ли тут тайного хода']) expect(SEARCH.test(yes), yes).toBe(true)
    for (const no of ['осматриваемся', 'осмотримся вокруг', 'ищем выход', 'идём к стене', 'открываем дверь']) expect(SEARCH.test(no), no).toBe(false)
    // «осмотреться» по-прежнему понимает и то, и другое — поиск проверяется раньше
    expect(LOOK.test('осматриваем стену')).toBe(true)
  })
})

describe('сценарный ведущий: свободные реплики', () => {
  it('на карте: приветствие, помощь, вопросы о партии, путь словами', async () => {
    const g = await table()
    // приветствие и «что делать» — помощь и где партия, а не «решите за столом»
    for (const hello of ['привет', 'Здравствуйте!', 'что нам делать?', 'помощь', 'как тут играть']) {
      const r = text(await g.say(hello))
      expect(r, hello).toContain('Я веду игру по Книге Жизни')
      expect(r, hello).toContain('Партия на карте: Золотой Город')
      expect(r, hello).not.toMatch(FALLBACK)
    }
    expect(text(await g.say('привет'))).toContain('Приветствую')
    // «спасибо», «ого» — ведущий молчит
    for (const chatter of ['спасибо', 'ого!', 'ха-ха', 'понятно']) expect(await g.say(chatter), chatter).toEqual([])
    // вопросы — из состояния игры
    expect(text(await g.say('сколько у нас денег?'))).toMatch(/^У партии \d+ монет[аы]?: Конан — \d+, Мерлин — \d+/)
    expect(text(await g.say('как герои?'))).toMatch(/Конан: жизни 20\/20\. Мерлин: жизни 10\/10, мана 3\/3/)
    expect(text(await g.say('что у нас есть?'))).toMatch(/Конан: надето — меч короткий/)
    expect(text(await g.say('какой сейчас день?'))).toBe('Идёт день 1.')
    expect(text(await g.say('какой у нас уровень?'))).toMatch(/Конан — воин, 0 уровень, опыт 0 \(до следующего уровня 2000\)/)
    expect(text(await g.say('где трактир?'))).toMatch(/В локации «Золотой город» есть лавка и трактир — сначала войдите в неё/)
    expect(text(await g.say('кто такой гнолл?'))).toMatch(/^Гнолл: 2 уровень, защита 11\. По Бестиарию: «Полулюди с головой крысы\./)
    expect(text(await g.say('осматриваемся'))).toContain('Партия на карте: Золотой Город')
    // место, которого партия не знает, не называется; известные — перечислены
    const far = text(await g.say('идём в Замок Чёрного мага'))
    expect(far).toMatch(/^Такого места на вашей карте нет\. Известные места: /)
    expect(far).not.toContain('Чёрного мага')
    // путь словами: один за столом — сразу в дорогу
    const road = await g.say('идём в Северный Форт')
    expect(text(road)).toContain('Партия прибыла: Северный Форт')
    expect(labels(road)).toContain('🚪 Войти: Северный Форт')
    expect((await g.room()).state.worldNodeId).toBe('severnyy-fort')
    // «заходим» — войти в локацию, у которой стоит партия
    expect(text(await g.say('заходим в форт'))).toContain('Вы входите: «Северный форт»')
    expect((await g.room()).state.locationId).toBe('severnyy-fort')
  })

  it('в локации: вход, сцена, вопросы, выходы, выход из города', async () => {
    const g = await table()
    const enter = await g.call('enterLocation', ['zolotoy-gorod'])
    expect(text(enter)).toBe('Вы входите: «Золотой город». Впереди ворота.')
    // у входа: «осматриваемся» и «что мы видим?» — выходы, «идём в город» — единственный выход
    for (const look of ['осматриваемся', 'что мы видим?', 'оглядываемся']) {
      const r = await g.say(look)
      expect(text(r), look).toBe('Вы у входа в локацию «Золотой город». Впереди ворота.')
      expect(labels(r), look).toEqual(['🚪 Вперёд: ворота'])
    }
    const scene = await g.say('идём в город')
    expect(text(scene)).toContain('Золотой город, помещение 40.')
    expect(labels(scene)).toContain('⚔ Бой: Гнолл')
    // при первом входе — связка-атмосфера (слова ведущего), при повторном её нет
    expect(text(scene).split('\n\n').length).toBe(4)
    // сцена заново — на любую форму «осмотреться» и на «что здесь?»
    for (const look of ['осматриваемся', 'осмотримся вокруг', 'что мы видим?', 'что здесь?']) {
      const r = text(await g.say(look))
      expect(r, look).toContain('помещение 40 (вы здесь уже были)')
    }
    expect(text(await g.say('кто здесь?'))).toBe('Перед вами: Гнолл (2 ур., защита 11).')
    expect(text(await g.say('где лавка?'))).toContain('В локации «Золотой город» есть лавка и трактир: кнопка «Лавка» на экране локации.')
    // «идём дальше» и «идём в ворота» (ворота позади) — куда можно идти, с кнопкой «покинуть»
    for (const on of ['идём дальше', 'пошли', 'идём в ворота']) {
      const r = await g.say(on)
      expect(text(r), on).toMatch(/^Куда дальше\? Впереди площадь, впереди справа улица/)
      expect(labels(r).at(-1), on).toBe('🚪 Покинуть локацию')
    }
    const back = await g.say('назад')
    expect(text(back)).toMatch(/^В ту сторону прохода нет\./)
    expect(labels(back)).toContain('🚪 Покинуть локацию')
    // отдых, лавка, лечение — что есть здесь и где кнопка
    const rest = await g.say('отдыхаем')
    expect(text(rest)).toMatch(/^В трактире можно отдохнуть: 2 монеты с героя за сутки/)
    expect(labels(rest)).toEqual(['Отдохнуть сутки'])
    expect(text(await g.say('покупаем меч'))).toContain('есть лавка и трактир')
    expect(text(await g.say('лечимся'))).toMatch(/^Лечить умеет: Брат Тук \(мана 3\/3\)/)
    // чего книга не предлагает: находки — коротко; прочее — решение стола, и вариант книги в нём первым
    expect(text(await g.say('берём монеты'))).toBe('Взять здесь нечего: книга ничего не предлагает.')
    const first = await g.say('говорим со стражником')
    expect(text(first)).toMatch(/в книге такого действия нет\. Решите за столом/)
    expect(labels(first).slice(0, 2)).toEqual(['⚔ Бой: Гнолл', '🚪 Куда идти'])
    // вторая непонятая реплика подряд — без повтора подсказки
    const second = text(await g.say('даём стражнику монету'))
    expect(second).toMatch(FALLBACK)
    expect(second).not.toContain('Решите за столом')
    expect(second).toContain('напишите «помощь»')
    // после запасного ответа кнопки сцены по-прежнему понимаются словами
    const fight = text(await g.say('деремся'))
    expect(fight).toContain('Бой! Противники: Гнолл (2 ур., защита 11)')
    // первая встреча — строка из Бестиария, дословно
    expect(fight).toContain(`Гнолл — по Бестиарию: «${idx.monster('gnoll').description.split(/(?<=[.!?…])\s+/)[0]}»`)
  })

  it('идёт бой: ведущий говорит про бой, а не предлагает кубики; после боя — «выходим из города»', async () => {
    const g = await table()
    await g.call('enterLocation', ['zolotoy-gorod'])
    await g.say('вперёд')
    await g.say('атакуем гнолла')
    expect((await g.room()).state.combat).toBeTruthy()
    // реплика не про бой: чей ход, кто против партии и как ходить словами
    const during = await g.say('поём боевую песню')
    expect(text(during)).toMatch(/^Идёт бой, раунд 1, ход героев — ещё не ходили: Конан, Мерлин, Брат Тук, Бильбо\. Противники: Гнолл\. Ходы — словами \(«стреляю в гнолла»/)
    expect(labels(during)).toEqual([])
    // подряд — коротко
    expect(text(await g.say('осматриваемся'))).toBe('Бой ещё идёт. Раунд 1, дистанция, ход героев — ещё не ходили: Конан, Мерлин, Брат Тук, Бильбо.')
    // имя противника без слова боя — не удар: никто не сходил
    expect(text(await g.say('попробуем договориться с гноллом'))).toMatch(/^Бой ещё идёт\./)
    expect((await g.room()).state.combat!.acted).toEqual([])
    // вопросы и в бою — по делу
    expect(text(await g.say('кто здесь?'))).toBe('В бою против вас: Гнолл (2 ур., защита 11).')
    expect(text(await g.say('как герои?'))).toMatch(/Конан: жизни \d+\/20/)
    // сцена по номеру своего помещения — без кнопки боя, который уже идёт
    const again = await g.say('40')
    expect(text(again)).toContain('помещение 40')
    expect(labels(again).some((l) => l.startsWith('⚔'))).toBe(false)
    // из боя не уйти
    expect(text(await g.say('выходим из города'))).toMatch(/^(Идёт бой|Бой ещё идёт)/)
    expect((await g.room()).state.locationId).toBe('zolotoy-gorod')
    // бой окончен — выход словами, дальше путь словами
    const room = await g.room()
    for (const m of room.state.combat!.monsters) m.dead = true
    room.state.combat!.finished = 'victory'
    await g.call('endCombat', [])
    // из локации к другому месту карты — сначала выйти
    const stay = await g.say('идём в Северный Форт')
    expect(text(stay)).toBe('Сначала покиньте локацию «Золотой город» — тогда и в путь.')
    expect(labels(stay)).toEqual(['🚪 Покинуть локацию'])
    const out = text(await g.say('выходим из города'))
    expect(out).toMatch(/^Партия покидает локацию «Золотой город»\./)
    expect((await g.room()).state.locationId).toBeNull()
    // «осмотреться» после выхода не перечитывает помещение, из которого ушли
    expect(text(await g.say('осматриваемся'))).toContain('Партия на карте: Золотой Город')
  })

  it('встреча в пути держит партию; «идём дальше» после неё предлагает продолжить путь', async () => {
    const g = await table()
    // первый день — встреча, первый параграф главы «Дорога» (на партию нападают)
    const seq = [0, 0]; let i = 0
    setRng(() => seq[i++] ?? 0.99)
    const met = await g.say('идём в Северный Форт')
    expect(text(met)).toContain('Партия в пути')
    expect(text(met)).toContain('В пути (§ 1).')
    await until(() => !!g.me.state.combat)
    // бой идёт — в путь нельзя
    expect(text(await g.say('идём в Северный Форт'))).toMatch(/^(Идёт бой|Бой ещё идёт)/)
    const room = await g.room()
    for (const m of room.state.combat!.monsters) m.dead = true
    room.state.combat!.finished = 'victory'
    await g.call('endCombat', [])
    setRng(() => 0.99)
    const on = await g.say('идём дальше')
    expect(text(on)).toMatch(/^Куда дальше\? Вы шли в «Северный Форт» — ещё \d+ клет/)
    expect(labels(on)[0]).toMatch(/^🧭 Продолжить путь: Северный Форт \(\d+ клет/)
    await g.me.c.choose(on[0].id, on[0].choices![0].id)
    await until(() => g.me.state.worldNodeId === 'severnyy-fort')
  })

  it('двое за столом: «выходим из города» — предложение команде, а не уход одного', async () => {
    setRng(() => 0.99)
    const s = await createGameServer({ port: 0, staticDir: null, world: W, voteMs: 60_000, limits: { chat: fast, cmd: fast, choose: fast, toGm: fast, room: fast } }); servers.push(s)
    const host = client(s), guest = client(s)
    const j = await host.c.create('Иван', 'script')
    await guest.c.join(j.code, 'Пётр')
    await host.c.call('quickStart', [])
    await until(() => guest.state?.heroes.length === 4)
    await host.c.claimHero(host.state.heroes[0].uid)
    await guest.c.claimHero(guest.state.heroes[1].uid)
    await until(() => guest.room?.active.length === 2)
    await host.c.call('enterLocation', ['zolotoy-gorod'])
    await s.gm.idle()
    await guest.c.chat('выходим из города', true)
    await until(() => host.chat.some((m) => m.from === 'gm' && m.text === 'Пётр предлагает покинуть локацию.'))
    const offer = host.chat.find((m) => m.text === 'Пётр предлагает покинуть локацию.')!
    await until(() => !!host.chat.find((m) => m.id === offer.id)?.votes)
    expect(host.state.locationId).toBe('zolotoy-gorod')
    // второй согласен — решение сразу
    await host.c.choose(offer.id, offer.choices![0].id)
    await until(() => host.state.locationId === null)
    expect(host.chat.some((m) => m.from === 'gm' && m.text.startsWith('Партия покидает локацию «Золотой город»'))).toBe(true)
  })

  it('возврат за стол после перерыва: ведущий напоминает, на чём остановились, — один раз', async () => {
    const g = await table()
    await g.call('enterLocation', ['zolotoy-gorod'])
    await g.say('вперёд')
    const room = await g.room()
    const recaps = () => room.chat.filter((m) => m.from === 'gm' && m.text.startsWith('С возвращением!'))
    // зашёл снова через пять минут — напоминания нет
    for (const m of room.chat) m.t -= 5 * 60_000
    const again = client(g.s)
    await again.c.join(g.j.code, 'Иван', g.j.token)
    await g.settle()
    expect(recaps()).toHaveLength(0)
    // прошло больше порога — напоминание: место, день, выходы и состояние героев
    for (const m of room.chat) m.t -= RECAP_AFTER_MS + 20 * 3_600_000
    const later = client(g.s)
    await later.c.join(g.j.code, 'Иван', g.j.token)
    await g.settle()
    expect(recaps()).toHaveLength(1)
    const said = recaps()[0]
    expect(said.text).toMatch(/^С возвращением! Прошло 2\d час/)
    expect(said.text).toContain('Вы в локации «Золотой город», помещение 40, день 1.')
    expect(said.text).toContain('Конан: жизни 20/20')
    expect(said.choices!.map((c) => c.label)).toEqual(['👁 Осмотреться', '🧭 Где мы'])
    // второй игрок входит следом — второго напоминания нет
    const friend = client(g.s)
    await friend.c.join(g.j.code, 'Пётр')
    await g.settle()
    expect(recaps()).toHaveLength(1)
  })
})

describe('сценарный ведущий: разбор слов', () => {
  it('«осмотреться» во всех формах; «выходим из…» — это выход, «выходим» — нет; трактирщик — не трактир', () => {
    for (const x of ['осматриваемся', 'осмотримся', 'осмотреться', 'оглядываемся', 'рассматриваем стены', 'обыскиваем дом', 'поищем']) expect(LOOK.test(x), x).toBe(true)
    for (const x of ['выходим из города', 'уходим отсюда', 'покидаем замок', 'на карту', 'выйдем наружу', 'уходим прочь из этого места']) expect(LEAVE.test(x), x).toBe(true)
    for (const x of ['выходим', 'уходим', 'идём дальше', 'выход где?']) expect(LEAVE.test(x), x).toBe(false)
    for (const x of ['отдыхаем', 'идём в трактир', 'переночуем', 'привал']) expect(REST.test(x), x).toBe(true)
    for (const x of ['поговорим с трактирщиком', 'трактирщик врёт']) expect(REST.test(x), x).toBe(false)
    for (const x of ['спасибо', 'ок', 'ха-ха-ха', 'ого!']) expect(SMALLTALK.test(x), x).toBe(true)
    for (const x of ['спасибо, идём дальше', 'окно открываем']) expect(SMALLTALK.test(x), x).toBe(false)
  })

  it('монстр называется полным именем; место на карте — всем названием или словом, которого нет у других мест', () => {
    expect(monsterNamed('кто такой гнолл')).toBe('gnoll')
    expect(monsterNamed('что за серебряный дракон')).toBe('serebryanyy-drakon')
    expect(monsterNamed('кто такой трактирщик')).toBeNull()
    const all = { seenNodes: W.nodes.map((n) => n.id), worldNodeId: 'zolotoy-gorod', startNodeId: 'zolotoy-gorod', visited: {} } as unknown as GameState
    const named = (t: string) => placesNamed(t, all, W).found.map((f) => f.node.id)
    expect(named('идём в северный форт')).toEqual(['severnyy-fort'])
    expect(named('в форт')).toEqual(['severnyy-fort'])
    expect(named('к назгулам')).toEqual(['zamok-korolya-nazgulov'])
    expect(named('едем в замок чёрного мага')).toEqual(['zamok-chernogo-maga'])
    // «в город», «в замок» — слова общие для нескольких мест: не угадываем
    expect(named('идём в город')).toEqual([])
    expect(named('идём в замок')).toEqual([])
    // туман: неразведанное место назвать нельзя
    const start = { worldNodeId: 'zolotoy-gorod', startNodeId: 'zolotoy-gorod', visited: {} } as unknown as GameState
    expect(placesNamed('идём в замок чёрного мага', start, W).found).toEqual([])
  })

  it('вопрос не про состояние игры уходит в текст сцены', () => {
    const state = { heroes: [], day: 3, locationId: null, worldNodeId: null } as unknown as GameState
    expect(stateAnswer('зачем он напал?', state, W, null)).toBeNull()
    expect(stateAnswer('какой сейчас день?', state, W, null)).toBe('Идёт день 3.')
    expect(stateAnswer('кто здесь?', state, W, null)).toBe('Партия не в помещении: вокруг никого.')
  })

  it('связки-атмосфера: по локации и виду места, без повтора подряд; строка Бестиария — первое предложение статьи', () => {
    const a = enterFlavor('zolotoy-gorod', 'улица', 3)
    expect(a).toBeTruthy()
    expect(enterFlavor('zolotoy-gorod', 'улица', 3, a)).not.toBe(a)
    // у вида места свои фразы: на том же номере помещения коридор и башня звучат по-разному хотя бы где-то
    const seeds = [0, 1, 2, 3, 4, 5]
    expect(seeds.some((n) => enterFlavor('krepost-rytsarey', 'коридор', n) !== enterFlavor('krepost-rytsarey', 'башня', n))).toBe(true)
    // места без плана — только фразы локации
    expect(['Где-то вдали звенит колокол.', 'Под сапогами скрипит песок, нанесённый ветром с улиц.', 'Солнце играет на золочёных крышах.']).toContain(enterFlavor('zolotoy-gorod', undefined, 7))
    expect(bestiaryLine('zombi')).toBe(`Зомби — по Бестиарию: «${idx.monster('zombi').description.split(/(?<=[.!?…])\s+/)[0]}»`)
    expect(bestiaryLine('net-takogo')).toBeNull()
  })
})

// Прогон 2026-12-11: 132 обычные фразы в семи сценах. Ведущий не понял 37, а несколько понял неверно — и это хуже:
// на «поговорить с орками» нажимал вариант «Напасть на орков», на «поехали на север» уводил партию в Северный Форт.
describe('сценарный ведущий: вечер 2026-12-11', () => {
  const node = (id: string): ScriptAction => ({ t: 'node', loc: 'zamok-chernogo-maga', n: 1, id })
  const one = (label: string, action: ScriptAction) => [{ id: 'x', label, action }]

  it('вариант книги нажимается, когда сходится действие, а не только существительное', () => {
    const orcs = one('▸ Напасть на орков', node('b'))
    for (const no of ['поговорить с орками', 'подкупить орков', 'даём оркам монеты', 'проходим мимо орков', 'пробуем проскользнуть мимо орков']) expect(matchChoice(no, orcs), no).toBeNull()
    for (const yes of ['нападаем на орков', 'бьём орков', 'напасть', 'мочим орков', 'атакуем орков', 'орков!']) expect(matchChoice(yes, orcs), yes).toEqual({ pick: 'x' })
    const chest = one('▸ Открыть сундук жнеца', node('c'))
    for (const no of ['помогаем жнецу копать', 'нападаем на жнеца', 'поговорить со жнецом']) expect(matchChoice(no, chest), no).toBeNull()
    for (const yes of ['открыть сундук', 'открываем сундук жнеца', 'сундук']) expect(matchChoice(yes, chest), yes).toEqual({ pick: 'x' })
    // подпись с условием книги — по глаголу; плата — по намерению, хотя глагол другой
    expect(matchChoice('освобождаем пленника', one('▸ Если вы его освобождаете', node('d')))).toEqual({ pick: 'x' })
    expect(matchChoice('даём ему монеты', one('▸ Заплатить 5 монет', node('e')))).toEqual({ pick: 'x' })
  })

  it('бой начинают слова боя: «договориться с огром» и «обойти огра» боя не начинают', () => {
    const fight = one('⚔ Бой: Огр', { t: 'fight', specs: [{ monsterId: 'ogr', count: 1 }] })
    for (const no of ['попробуем договориться с огром', 'обойти огра', 'крадёмся мимо огра', 'спрашиваем огра про сундук']) expect(matchChoice(no, fight), no).toBeNull()
    for (const yes of ['нападаем на огра', 'бьём огра', 'бью огра', 'атакую', 'в бой!', 'убить огра', 'мочим его', 'стреляю в огра из арбалета', 'кастую магическую стрелу в огра', 'огра!']) expect(matchChoice(yes, fight), yes).toEqual({ pick: 'x' })
    // «бой» внутри другого слова — не бой
    for (const calm of ['обойти', 'обойдём', 'разбойники']) expect(intentKinds(calm).has('fight'), calm).toBe(false)
  })

  it('слова: ждать, отступать, да и нет, дороги; «подкупить» — не лавка', () => {
    for (const yes of ['подождём', 'ждём пока уйдут', 'постоим тут']) expect(WAIT.test(yes), yes).toBe(true)
    for (const no of ['каждому по монете', 'идём дальше']) expect(WAIT.test(no), no).toBe(false)
    for (const yes of ['отступаем', 'убегаем', 'бежим!', 'уносим ноги']) expect(RETREAT.test(yes), yes).toBe(true)
    for (const yes of ['да', 'нет', 'ладно, давай', 'соглашаемся', 'отказываемся', 'не будем']) expect(YESNO.test(yes), yes).toBe(true)
    for (const no of ['да, берём монеты', 'нет ли тут двери', 'давай налево']) expect(YESNO.test(no), no).toBe(false)
    for (const yes of ['куда можно пойти?', 'что есть поблизости?', 'какие тут дороги?', 'покажи карту', 'карта', 'отправляемся в путь', 'куда тут можно пойти?', 'какие здесь выходы?']) expect(ROUTES.test(yes), yes).toBe(true)
    for (const no of ['идём в путь к форту', 'куда делись монеты?', 'покажи инвентарь']) expect(ROUTES.test(no), no).toBe(false)
    for (const yes of ['го', 'погнали', 'проходим', 'обходим', 'идём мимо']) expect(ONWARD.test(yes), yes).toBe(true)
    expect(SHOP.test('подкупить орков')).toBe(false)
    expect(SHOP.test('хочу купить меч')).toBe(true)
    expect(REST.test('снимаем комнату')).toBe(true)
  })

  it('сторона света места не называет: «поехали на север» партию никуда не ведёт', () => {
    const s = blankGame()
    expect(placesNamed('поехали на север', s, W).found).toEqual([])
    expect(placesNamed('идём в северный форт', s, W).found.map((f) => f.node.name)).toEqual(['Северный Форт'])
    expect(placesNamed('в форт', s, W).found.map((f) => f.node.name)).toEqual(['Северный Форт'])
  })

  it('на карте: куда можно пойти, сколько идти, место вне карты, кто в партии', async () => {
    const g = await table()
    for (const ask of ['куда можно пойти?', 'покажи карту', 'отправляемся в путь']) {
      const r = await g.say(ask)
      expect(text(r), ask).toMatch(/Партия на карте: Золотой Город, день 1\. Известные места: Северный Форт — 3 клетки\./)
      expect(labels(r), ask).toEqual(['🚪 Войти: Золотой Город', '🧭 В путь: Северный Форт (3 клетки)'])
    }
    const far = await g.say('сколько идти до северного форта?')
    expect(text(far)).toBe('До места «Северный Форт» — 3 клетки: столько же дней пути пешком.')
    expect(labels(far)).toEqual(['🧭 В путь: Северный Форт (3 клетки)'])
    expect(text(await g.say('где замок чёрного мага?'))).toMatch(/^«Замок Чёрного мага»: на вашей карте этого места пока нет — карта открывается по дороге\./)
    // на экране уже есть кнопка «В путь: Северный Форт» — «на север» не нажимает и её
    expect(text(await g.say('поехали на север'))).toMatch(/^Такого места на вашей карте нет\./)
    expect((await g.room()).state.worldNodeId).toBe('zolotoy-gorod')
    expect(text(await g.say('кто в партии?'))).toMatch(/^Конан — воин, 0 уровень/)
    expect(text(await g.say('начинаем'))).toContain('Я веду игру по Книге Жизни')
  })

  it('у ворот и в помещении: выходы словами, ждать, внутрь, да и нет, вопрос без предмета', async () => {
    const g = await table()
    await g.say('заходим в город')
    const ways = await g.say('куда тут можно пойти?')
    expect(text(ways)).toBe('Куда дальше? Впереди ворота.')
    expect(labels(ways)).toEqual(['🚪 Вперёд: ворота', '🚪 Покинуть локацию'])
    expect(text(await g.say('подождём'))).toMatch(/^Вы ждёте\. Ничего не меняется/)
    await g.say('давай внутрь')
    expect((await g.room()).state.room).toBe(40)
    // на улице гнолл поджигает дом: выбора книга не предлагает — «да» не молчит и не зовёт кубики
    const yes = await g.say('да')
    expect(text(yes)).toBe('Соглашаться и отказываться здесь не с чем: выбора книга не предлагает.')
    expect(text(await g.say('что он делает?'))).toMatch(/^По книге: «Вы идете по городской улице и внезапно натыкаетесь на гнолла/)
    // «договориться» боя не начинает, «бью» — начинает
    const talk = await g.say('попробуем договориться с гноллом')
    expect(text(talk)).toMatch(FALLBACK)
    expect((await g.room()).state.combat).toBeNull()
    await g.say('бью гнолла')
    expect((await g.room()).state.combat).toBeTruthy()
    expect(text(await g.say('чей ход?'))).toMatch(/^Идёт бой, раунд 1/)
    expect(text(await g.say('сколько жизней у гнолла?'))).toMatch(/^Сколько жизней у противника, ведущий не говорит/)
  })
})

describe('сценарный ведущий: бой словами', () => {
  /** Стол, у которого уже идёт бой с гноллом на улице Золотого города (§ 40) */
  async function fight() {
    const g = await table()
    await g.call('enterLocation', ['zolotoy-gorod'])
    await g.say('вперёд')
    const start = text(await g.say('атакуем гнолла'))
    expect(start).toContain('Ходы — словами («стреляю в гнолла», «сходимся вплотную», «бью»')
    return g
  }

  it('слова боя: что значит реплика, как она делится на ходы, как узнаётся слово в другом падеже', () => {
    const cases: [string, FightIntent | null][] = [
      ['бью гнолла', 'attack'], ['стреляю из арбалета', 'attack'], ['Конан рубит', 'attack'], ['бью в плечо', 'attack'], ['бьём дальше', 'attack'],
      ['колдую магическую стрелу', 'cast'], ['лечу Конана', 'cast'], ['бежим', 'flee'], ['выхожу из боя', 'flee'], ['пропускаю ход', 'skip'],
      ['сходимся вплотную', 'melee'], ['в ближний бой', 'melee'], ['ход монстров', 'monsters'], ['дальше', 'monsters'],
      ['заканчиваем ход', 'endTurn'], ['завершаем бой', 'finish'], ['осматриваемся', null], ['выходим из города', null],
      ['пью бутылку', 'drink'], ['Конан выпивает зелье', 'drink'], ['выпей вторую бутылку', 'drink'], ['читаю свиток', 'cast'], ['пьяный гнолл', null],
    ]
    for (const [say, want] of cases) expect(fightIntent(say), say).toBe(want)
    expect(fightClauses('Конан бьёт гнолла, Мерлин стреляет')).toEqual(['Конан бьёт гнолла', 'Мерлин стреляет'])
    // часть без своего действия относится к соседней: двое бьют одним ходом, лечат двоих одним заклинанием
    expect(fightClauses('Конан и Бильбо бьют гнолла')).toEqual(['Конан Бильбо бьют гнолла'])
    expect(fightClauses('Тук лечит Конана и Мерлина')).toEqual(['Тук лечит Конана Мерлина'])
    for (const [a, b] of [['стрела', 'стрелу'], ['меч', 'мечом'], ['гнолл', 'гнолла'], ['тук', 'туку'], ['магическая', 'магические']]) expect(like(a, b), `${a} — ${b}`).toBe(true)
    for (const [a, b] of [['маг', 'магическую'], ['вор', 'ворота'], ['тук', 'тут']]) expect(like(a, b), `${a} — ${b}`).toBe(false)
  })

  it('весь бой словами: дистанция, вплотную, удары по одному и все разом, ход монстров, трофеи', async () => {
    const g = await fight()
    // кубики: всё мимо
    setRng(() => 0)
    // на дистанции мечом не достать
    expect(text(await g.say('бью гнолла мечом'))).toBe('На дистанции можно только стрелять или колдовать: Конан ждёт ближнего боя.\nРаунд 1, дистанция, ход героев — ещё не ходили: Конан, Мерлин, Брат Тук, Бильбо.')
    // «стреляем» — все, кому есть чем
    const shots = text(await g.say('стреляем'))
    expect(shots).toContain('Мерлин атакует Гнолл (дротик): к18 = 1 против защиты 11 — промах.')
    expect(shots).toContain('Бильбо атакует Гнолл (арбалет): к18 = 1 против защиты 11 — промах.')
    expect(shots).toContain('На дистанции можно только стрелять или колдовать: Конан, Брат Тук ждут ближнего боя.')
    expect(shots).toMatch(/ещё не ходили: Конан, Брат Тук\. Стрелять им нечем: «сходимся вплотную» — и в ближний бой\.$/)
    // вплотную: инициатива за монстрами — они ходят сами, как у живого ведущего
    const close = text(await g.say('сходимся вплотную'))
    expect(close).toMatch(/^Инициатива: команда 1, монстры 1 — первыми атакуют монстры\.\nХод монстров\.\nГнолл атакует /)
    expect(close).toMatch(/Раунд 2, ход героев — ещё не ходили: Конан, Мерлин, Брат Тук, Бильбо\.$/)
    expect((await g.room()).state.combat).toMatchObject({ phase: 'melee', turn: 'heroes', round: 2 })
    // два хода одной репликой — один ответ
    const two = await g.say('Конан бьёт гнолла, Бильбо бьёт')
    expect(two).toHaveLength(1)
    expect(text(two)).toMatch(/^Конан атакует Гнолл \(меч короткий\).*\nБильбо атакует Гнолл \(меч короткий\).*\nРаунд 2, ход героев — ещё не ходили: Мерлин, Брат Тук\.$/)
    // кто сходил, второй раз не ходит
    expect(text(await g.say('Конан бьёт'))).toMatch(/^Конан уже сходил в этом раунде\./)
    // двое названных — один ход; сходили все — ход монстров и новый раунд
    const rest = text(await g.say('Мерлин и Тук бьют'))
    expect(rest).toMatch(/^Мерлин атакует Гнолл \(кинжал\).*\nБрат Тук атакует Гнолл \(палица\).*\nХод монстров\.\n/)
    expect(rest).toMatch(/Раунд 3, ход героев — ещё не ходили: Конан, Мерлин, Брат Тук, Бильбо\.$/)
    expect(text(await g.say('ход монстров'))).toBe('Сейчас ход героев.\nРаунд 3, ход героев — ещё не ходили: Конан, Мерлин, Брат Тук, Бильбо.')
    // кубики: всё в цель
    setRng(() => 0.99)
    expect(text(await g.say('бью орка'))).toMatch(/^Орк: такого противника в бою нет\. Против вас: Гнолл\./)
    expect(text(await g.say('Конан бьёт гнолла кулаком'))).toContain('Конан атакует Гнолл (голые руки): к18 = 18 против защиты 11 — попадание.')
    // без глагола — реплика из одних названий
    expect(text(await g.say('кинжалом!'))).toMatch(/^Мерлин атакует Гнолл \(кинжал\)/)
    expect(text(await g.say('Мерлин бьёт мечом'))).toMatch(/^Мерлин: такого оружия в руках нет\./)
    const kill = text(await g.say('бьём'))
    expect(kill).toContain('Гнолл повержен!')
    expect(kill).toMatch(/Бой выигран\. На поле боя — трофеи \(1\)\. Скажите «завершаем бой» \(трофеи заберёт ваш герой\) — или завершите его на экране «Бой»\.$/)
    expect((await g.room()).state.combat?.finished).toBe('victory')
    // бой решён: удар — напоминание; «завершаем бой» — трофеи герою и итог, как после кнопки на экране боя
    expect(text(await g.say('бьём'))).toMatch(/^Бой выигран\./)
    const end = text(await g.say('завершаем бой'))
    expect(end).toMatch(/^Бой окончен\. Победа!/)
    expect(end).toContain('Конан забирает трофей')
    expect((await g.room()).state.combat).toBeNull()
    expect(text(await g.say('завершаем бой'))).toBe('Боя сейчас нет: закрывать нечего.')
  })

  it('«бьём и идём дальше»: бой решён ударом и тут же закрыт', async () => {
    const g = await fight()
    setRng(() => 0.99)
    const said = await g.say('стреляем и идём дальше')
    expect(said).toHaveLength(2)
    expect(said[0].text).toMatch(/Гнолл повержен!\nБильбо получает \d+ очков опыта\.$/)
    expect(said[1].text).toMatch(/^Бой окончен\. Победа!/)
    expect((await g.room()).state.combat).toBeNull()
  })

  it('заклинания словами: «колдую» без названия, «лечу Конана на 2», «две магические стрелы в гнолла»', async () => {
    const g = await fight()
    setRng(() => 0.99)
    // без названия — ведущий спрашивает, какое
    expect(text(await g.say('колдую'))).toMatch(/^Какое заклинание\? Мерлин \(мана 3\/3\) знает: Магическая стрела\. Брат Тук \(мана 3\/3\) знает: Лечение\.\n/)
    // здорового не лечат: мана цела, ход за жрецом
    expect(text(await g.say('лечу Конана'))).toMatch(/^Конан не нуждается в лечении\.\nРаунд 1, дистанция, ход героев — ещё не ходили: Конан, Мерлин, Брат Тук, Бильбо\./)
    ;(await g.room()).state.heroes[0].lives = 12
    expect(text(await g.say('Тук лечит Конана на 2'))).toMatch(/^Брат Тук — «Лечение»: Конан \+2 жизни за 2 маны\./)
    const healed = (await g.room()).state
    expect(healed.heroes[0].lives).toBe(14)
    expect(healed.heroes[2].mana).toBe(1)
    expect(healed.combat!.acted).toEqual([healed.heroes[2].uid])
    // название в другом падеже и без слова «колдую»; число стрел — словами
    const arrows = text(await g.say('две магические стрелы в гнолла'))
    expect(arrows).toMatch(/^Мерлин произносит «Магическая стрела» \(−2 маны\)\./)
    expect((await g.room()).state.heroes[1].mana).toBe(1)
    // сходивший маг второй раз не колдует
    expect(text(await g.say('колдую магическую стрелу'))).toMatch(/^Мерлин уже сходил в этом раунде\./)
  })

  it('бутылки и свитки словами: «пью бутылку», «пью вторую», «читаю свиток», «колдую засыпание» по свитку', async () => {
    const g = await fight()
    setRng(() => 0.99)
    const room = await g.room()
    const s = room.session()
    const hero = (i: number) => room.state.heroes[i]
    const todo = 'ещё не ходили: Конан, Мерлин, Брат Тук, Бильбо.'
    expect(text(await g.say('пью бутылку'))).toMatch(/^Бутылок у ваших героев, которые могут пить, нет\./)
    // единственная бутылка; питьё — не действие раунда: герой после него ещё не ходил
    hero(0).lives = 10
    s.giveItem(hero(0).uid, 'bottle', '5', 1, true)
    const drunk = text(await g.say('Конан пьёт бутылку'))
    expect(drunk).toMatch(/^Конан пьёт из бутылки \(5\)\. /)
    expect(drunk).toContain(todo)
    expect(hero(0).lives).toBe(16)
    expect(hero(0).inventory.some((e) => e.kind === 'bottle')).toBe(false)
    expect(text(await g.say('Мерлин пьёт'))).toMatch(/^Мерлин: бутылок нет\./)
    // разные бутылки — ведущий спрашивает, какую: по списку («вторую») или по этикетке («бутылку 4»)
    s.giveItem(hero(0).uid, 'bottle', '4', 1, true)
    s.giveItem(hero(0).uid, 'bottle', '6', 1, true)
    s.giveItem(hero(0).uid, 'bottle', '2', 1, false)
    expect(text(await g.say('пью бутылку'))).toMatch(/^Какую бутылку\? У героя Конан: 1\) Бутылка \(4\): \+1к3 жизней; 2\) Бутылка \(6\): восстанавливает все жизни; 3\) Бутылка без этикетки\. Скажите «пью вторую»\./)
    expect(text(await g.say('пью вторую'))).toMatch(/^Конан пьёт из бутылки \(6\)\. /)
    expect(hero(0).lives).toBe(hero(0).maxLives)
    expect(text(await g.say('выпиваю бутылку 4'))).toMatch(/^Конан пьёт из бутылки \(4\)\. /)
    expect(hero(0).inventory.filter((e) => e.kind === 'bottle')).toHaveLength(1)
    expect(room.state.combat!.acted).toEqual([])

    // свиток: воину он просто пергамент — ход не потрачен
    s.giveItem(hero(0).uid, 'scroll', 'mage-tma', 1)
    expect(text(await g.say('Конан читает свиток'))).toMatch(/^Конан: Воин не владеет магией — для него свиток просто пергамент\./)
    expect(text(await g.say('Бильбо читает свиток'))).toMatch(/^Бильбо: свитков в мешке нет\./)
    // единственный свиток жреца: маны не стоит, свиток сгорает, ход потрачен
    s.giveItem(hero(2).uid, 'scroll', 'priest-hrustalnyy-schit', 1)
    const shield = text(await g.say('Тук читает свиток'))
    expect(shield).toMatch(/^Брат Тук произносит «Хрустальный щит»\./)
    expect(shield).toContain('Свиток рассыпается в холодном белом огне.')
    expect(hero(2).mana).toBe(3)
    expect(hero(2).inventory.some((e) => e.kind === 'scroll')).toBe(false)
    expect(room.state.combat!.acted).toEqual([hero(2).uid])
    // два разных свитка — какой; заклинание, названное целиком, читается по свитку и без слова «свиток»
    s.giveItem(hero(1).uid, 'scroll', 'mage-zasypanie', 1)
    s.giveItem(hero(1).uid, 'scroll', 'mage-ognennye-pchely', 1)
    expect(text(await g.say('читаю свиток'))).toMatch(/^Какой свиток\? У героя Мерлин: Засыпание, Огненные пчелы\./)
    const sleep = text(await g.say('колдую засыпание на гнолла'))
    expect(sleep).toMatch(/^Мерлин произносит «Засыпание»\./)
    expect(sleep).toContain('Свиток рассыпается в холодном белом огне.')
    expect(hero(1).mana).toBe(3)
    expect(hero(1).inventory.filter((e) => e.kind === 'scroll').map((e) => e.ref)).toEqual(['mage-ognennye-pchely'])
    // а заклинание из книги по-прежнему берётся из книги: свиток цел
    s.giveItem(hero(1).uid, 'scroll', 'mage-magicheskaya-strela', 1)
    expect(text(await g.say('колдую магическую стрелу'))).toMatch(/^Мерлин уже сходил в этом раунде\./)
    expect(hero(1).inventory.filter((e) => e.kind === 'scroll')).toHaveLength(2)
  })

  it('двое за столом: словами ходят только своими героями и ничьими', async () => {
    setRng(() => 0)
    const s = await createGameServer({ port: 0, staticDir: null, world: W, voteMs: 60_000, limits: { chat: fast, cmd: fast, choose: fast, toGm: fast, room: fast } }); servers.push(s)
    const host = client(s), guest = client(s)
    const j = await host.c.create('Иван', 'script')
    await guest.c.join(j.code, 'Пётр')
    await host.c.call('quickStart', [])
    await until(() => guest.state?.heroes.length === 4)
    await host.c.claimHero(host.state.heroes[0].uid)
    await guest.c.claimHero(guest.state.heroes[1].uid)
    await until(() => guest.room?.active.length === 2)
    const room = (await s.store.get(j.code))!
    room.session().startEncounter([{ monsterId: 'gnoll', count: 2 }])
    const [konan, merlin, , bilbo] = room.state.heroes
    const gm = () => host.chat.filter((m) => m.from === 'gm')
    const say = async (who: typeof host, line: string) => {
      const from = gm().length
      await who.c.chat(line, true)
      await until(() => gm().length > from)
      await s.gm.idle()
      return gm().slice(from).map((m) => m.text).join('\n')
    }
    // чужим героем не ходят
    expect(await say(guest, 'Конан пропускает ход')).toMatch(/^Конан: не ваш герой — им ходит его игрок\./)
    expect(room.state.combat!.acted).toEqual([])
    // свой герой; одноимённых противников различает номер
    expect(await say(guest, 'стреляю во второго гнолла')).toMatch(/^Мерлин атакует Гнолл 2 \(дротик\)/)
    expect(room.state.combat!.acted).toEqual([merlin.uid])
    // «стреляем» гостя — свои и ничьи: Мерлин уже сходил, стреляет Бильбо, жрецу нечем
    expect(await say(guest, 'стреляем')).toMatch(/^Бильбо атакует Гнолл \(арбалет\).*\nНа дистанции можно только стрелять или колдовать: Брат Тук ждёт ближнего боя\./)
    expect(room.state.combat!.acted).toEqual([merlin.uid, bilbo.uid])
    // хозяин ходит своим
    expect(await say(host, 'пропускаю')).toMatch(/^Конан пропускает ход\./)
    expect(room.state.combat!.acted).toEqual([merlin.uid, bilbo.uid, konan.uid])
  })
})
