/**
 * Прогон кампании целиком ботом: партия от быстрого старта до дуэли с Чёрным магом — по карте мира, по планам локаций из
 * помещения в соседнее, с настоящими боями, лавкой, трактиром и встречами в пути. Обход книги (book-walk.ts) проверяет
 * каждый параграф отдельно; здесь проверяется вся партия: где гибнут, где застревают, проходима ли игра.
 *
 * Бот играет тем же, чем игрок за столом со сценарным ведущим: кнопками ведущего и командами экранов (карта, бой, лавка,
 * лист героя). Текст книги он не читает и вперёд по дереву не заглядывает: что выбрать — решает кубик с весами манеры
 * игры; о монстрах знает то же, что открытый игрокам Бестиарий. Манеры:
 * - explorer — исследователь: обходит локации, берёт находки, пробует варианты, дерётся, когда силы позволяют;
 * - cautious — осторожный: вариантов и боёв избегает, в замок идёт позже;
 * - rusher — напролом: с первого дня идёт в Замок Чёрного мага и дерётся со всеми, кто стоит на пути.
 *
 * Сбои (issues): исключение из кода, сломанная реплика ведущего, тупик (нет хода), нарушенный инвариант состояния.
 *
 * Запуск: pnpm qa:campaign [игр на манеру] [манера …] [настройка=on|off …]  → отчёт в tools/qa/out/campaign.md
 * Настройка игры (RULE_OPTIONS) — чтобы сравнить трудность: pnpm qa:campaign 100 topRollHits=off
 * Тест tests/campaign.test.ts требует, чтобы сбоев не было.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { idx } from '@/data'
import worldJson from '@/data/world.json'
import type { Spell, WorldMap } from '@/types'
import type { CombatState, GameRules, GameState, Hero } from '@/engine/model'
import { RULE_OPTIONS, type RuleId } from '@/engine/rules'
import { seededRng, setRng } from '@/engine/dice'
import { heroWeapons, isActive, isConscious } from '@/engine/character'
import { aliveMonsters } from '@/engine/combat'
import { canCast, needsMonsterTarget } from '@/engine/spells'
import { exitsFrom } from '@/engine/plans'
import { SERVICES, knownNodes, shortestRoute } from '@/engine/world'
import { shopFit } from '@/engine/shop'
import { findNode, unresolved } from '@/game/tree'
import { blankGame, runCommand, type CommandArgs, type CommandName, type CommandResult } from '@/game/session'
import type { ChatChoice, ChatMessage } from '@/net/protocol'
import { Room, type Player, type ScriptAction } from '../../server/rooms'
import { ScriptedGm } from '../../server/gm/script'
import { treeAt } from '../../server/gm/offers'
import type { GmContext } from '../../server/gm/types'
import { gmEventFor } from '../../server/app'

export type Policy = 'explorer' | 'cautious' | 'rusher'
export const POLICIES: Policy[] = ['explorer', 'cautious', 'rusher']
const POLICY_NAME: Record<Policy, string> = { explorer: 'Исследователь', cautious: 'Осторожный', rusher: 'Напролом' }

/** Манера игры: вероятности согласиться на вариант, проверку удачи, игру в кости, плату, выпить неизвестную бутылку;
 *  fight — во сколько раз противник может быть сильнее партии; castle — с какого среднего уровня идти в замок */
interface Traits { choice: number; luck: number; game: number; pay: number; drink: number; fight: number; castle: number }
const TRAITS: Record<Policy, Traits> = {
  explorer: { choice: 0.7, luck: 0.8, game: 0.5, pay: 0.4, drink: 0.5, fight: 1.5, castle: 5 },
  cautious: { choice: 0.35, luck: 0.4, game: 0.1, pay: 0.2, drink: 0, fight: 0.7, castle: 7 },
  rusher: { choice: 0, luck: 0, game: 0, pay: 0, drink: 0.5, fight: 0, castle: 0 },
}
/** Сколько раз подряд партия уходит из замка ни с чем, прежде чем признать: он ей не по силам */
const CASTLE_TRIES = 6

const CASTLE = 'zamok-chernogo-maga'
/** С какого раунда бой считается затяжным: бот бросает его (стороны не могут попасть друг в друга) */
const STALEMATE = 40

export interface Fight {
  where: string
  foes: string
  outcome: 'victory' | 'fled' | 'defeat'
  rounds: number
  day: number
  /** средний уровень живых героев перед боем */
  level: number
}

export interface Death { hero: string; cls: string; level: number; day: number; where: string; cause: string }

export interface CampaignResult {
  seed: number
  policy: Policy
  /** victory — Чёрный маг повержен; wiped — все герои мертвы; gaveup — замок не по силам: партия отступилась;
   *  stuck — у бота нет хода (сбой); timeout — предел шагов или дней */
  outcome: 'victory' | 'wiped' | 'gaveup' | 'stuck' | 'timeout'
  day: number
  steps: number
  where: string
  /** уровни героев в конце (погибшие — тоже) */
  levels: number[]
  money: number
  fights: Fight[]
  deaths: Death[]
  /** пройдено помещений по локациям */
  rooms: Record<string, number>
  /** локации в порядке первого входа */
  locations: string[]
  /** встреч в пути */
  road: number
  /** новых героев взамен павших */
  recruits: number
  /** бой не выигран (бегство, поражение), а партия пошла из этого помещения дальше вглубь: после правила «кто стоит
   *  на пути» так бывает только с необязательным боем — по кнопке, без нападения */
  passedBy: number
  /** попыток дуэли с Чёрным магом */
  duels: number
  /** сколько раз партия уходила из замка, не дойдя до мага; где её остановили */
  castleFails: number
  stoppedAt: string[]
  /** помещения, из которых партию не пустили вглубь (страж не побеждён), и она ушла из локации */
  barredAt: string[]
  /** отказы игры на действия бота: текст → сколько раз */
  refusals: Record<string, number>
  /** сбои кода и разметки */
  issues: string[]
}

const QUIET: GmContext = {
  stateChanged() {}, roomChanged() {}, chat: (room, m) => room.addChat(m), updateChat() {}, delta() {}, done() {}, notice() {}, persist() {}, voting: () => false, vote() {},
}

/** Что ведущий и журнал не должны говорить никогда: сбой разметки или кода */
const BAD_SAY = /undefined|NaN|\[object |Вариант не найден|Список не найден|пока недоступен|Неверная отметка|Нет такого места|нет последствий/

const isGameError = (e: unknown): e is Error => e instanceof Error && e.name === 'GameError'

interface Opt { msg: ChatMessage; c: ChatChoice; action: ScriptAction }

const avg = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
/** Средний урон оружия: таблица по к6 или формула «2к6+2» */
function weaponPower(w: { attacks?: number[]; formula?: string }): number {
  if (w.attacks) return avg(w.attacks)
  const m = /(\d+)[кk](\d+)(?:\+(\d+))?/.exec(w.formula ?? '')
  return m ? (Number(m[1]) * (Number(m[2]) + 1)) / 2 + Number(m[3] ?? 0) : 2
}

/** Слова варианта, по которым игрок видит, что это бой или плата */
const FIGHT_WORDS = /напас|напад|атак|дра[тк]|сраз|убить|убива|бой|бить/i
const PAY_WORDS = /заплат|купи|плат|монет|дать|отда/i

const NAMES: Record<string, string[]> = {
  warrior: ['Борс', 'Гавейн', 'Ратмир'], barbarian: ['Кром', 'Вульф', 'Торг'], thief: ['Ловкач', 'Тень', 'Шустрый'], mage: ['Гальдор', 'Радагаст', 'Альтан'], priest: ['Брат Ансельм', 'Отец Лука', 'Брат Каст'],
}

export class Bot {
  readonly room: Room
  readonly gm: ScriptedGm
  readonly player: Player
  readonly world: WorldMap
  readonly t: Traits
  private readonly random: () => number
  readonly res: CampaignResult
  /** решения по необязательным кнопкам: место и действие → согласен ли */
  private decided = new Map<string, boolean>()
  /** отказы игры: место и действие → день (в тот же день кнопку больше не жмём) */
  private refused = new Map<string, number>()
  /** сколько раз нажата повторяемая кнопка (бросок «на каждый», игра в кости) */
  private pressed = new Map<string, number>()
  /** локации, которые бот больше не обходит: пройдены или слишком опасны */
  private done = new Set<string>()
  private retreats = new Map<string, number>()
  /** локации, откуда партию прогнали: вернуться не раньше этого среднего уровня */
  private notBefore = new Map<string, number>()
  /** помещения, где бой не выигран: по плану в них не возвращаемся */
  private avoid = new Set<string>()
  private fight: { combat: CombatState; where: string; foes: string; level: number } | null = null
  private lastFight: { where: string; outcome: Fight['outcome'] } | null = null
  private shopAt = ''
  private sharedAt = ''
  private restAt = ''
  private dead = new Set<string>()
  private seenChat = ''
  private seenLog = 0
  private gearSig = new Map<string, string>()
  private tried = new Set<string>()
  private castleReady = false
  /** с какого среднего уровня снова идти в замок (растёт после неудач) */
  private castleLevel: number
  /** последние действия бота — для описания сбоя */
  trail: string[] = []

  constructor(seed: number, readonly policy: Policy, rules: GameRules = {}) {
    setRng(seededRng(seed))
    this.random = seededRng((seed ^ 0x9e3779b9) >>> 0)
    this.t = TRAITS[policy]
    this.castleLevel = this.t.castle
    this.world = worldJson as unknown as WorldMap
    this.room = new Room('BOT', 'script', blankGame(), this.world)
    this.room.session().quickStart()
    for (const [id, on] of Object.entries(rules)) this.room.session().setRule(id as RuleId, !!on)
    this.player = this.room.addPlayer('Бот', true)
    this.player.heroUids = this.st.heroes.map((h) => h.uid)
    this.gm = new ScriptedGm(QUIET)
    this.res = { seed, policy, outcome: 'timeout', day: 1, steps: 0, where: '', levels: [], money: 0, fights: [], deaths: [], rooms: {}, locations: [], road: 0, recruits: 0, passedBy: 0, duels: 0, castleFails: 0, stoppedAt: [], barredAt: [], refusals: {}, issues: [] }
  }

  get st(): GameState { return this.room.state }
  private get alive(): Hero[] { return this.st.heroes.filter((h) => !h.status.dead) }
  private get awake(): Hero[] { return this.st.heroes.filter(isConscious) }
  private pick<T>(xs: readonly T[]): T { return xs[Math.floor(this.random() * xs.length)] }
  private chance(p: number): boolean { return this.random() < p }
  private note(what: string): void { this.trail.push(what); if (this.trail.length > 12) this.trail.shift() }
  private issue(what: string): void {
    const text = `${what} [${this.where()}, день ${this.st.day}; перед этим: ${this.trail.slice(-4).join(' → ')}]`
    if (!this.res.issues.some((x) => x.split(' [')[0] === what)) this.res.issues.push(text)
  }

  /** Где партия: помещение локации, встреча в пути или точка карты */
  where(): string {
    const s = this.st
    if (s.locationId) return `${s.locationId}:${s.room ?? 'вход'}`
    const road = this.roadScene()
    return road != null ? `doroga:${road}` : `карта:${s.worldNodeId}`
  }
  /** Встреча в пути, которую сейчас показывает ведущий */
  private roadScene(): number | null {
    const sc = this.room.script
    return !this.st.locationId && sc.locationId === 'doroga' && sc.n != null ? sc.n : null
  }

  // ---------- команды и кнопки ----------
  /** Команда экрана (карта, бой, лавка, лист героя) — как от клиента: после неё ведущий получает событие */
  private cmd<K extends CommandName>(name: K, ...args: CommandArgs<K>): boolean {
    const before = { ...this.st, pendingRoad: [...this.st.pendingRoad] } as GameState
    let result: CommandResult<K>
    try { result = runCommand(this.room.session(), name, args) } catch (e) {
      if (!isGameError(e)) throw e
      this.refuse(`${name}`, e.message)
      return false
    }
    this.last = result
    const ev = gmEventFor(name, this.room, before, args, result)
    if (ev) this.gm.handle(this.room, [ev], [])
    this.scan()
    return true
  }
  /** результат последней выполненной команды */
  private last: unknown
  /** Заклинание: команда прошла и сработало */
  private cast(heroUid: string, spellId: string, opts: CommandArgs<'cast'>[2]): boolean {
    return this.cmd('cast', heroUid, spellId, opts) && !!(this.last as { ok?: boolean } | undefined)?.ok
  }
  private refuse(key: string, text: string): void {
    this.refused.set(key, this.st.day)
    const short = text.replace(/\s+/g, ' ').replace(/\d+/g, 'N').slice(0, 90)
    this.res.refusals[short] = (this.res.refusals[short] ?? 0) + 1
    if (BAD_SAY.test(text)) this.issue(`отказ со сломанным текстом: ${text.slice(0, 120)}`)
  }
  private key(o: Opt): string { return `${this.where()}|${JSON.stringify(o.action)}` }

  /** Кнопки текущей сцены, которые ещё не нажаты (новые — первыми, одно действие — одна кнопка) */
  private options(): Opt[] {
    const gmMsgs = this.room.chat.filter((m) => m.from === 'gm' && m.choices?.length)
    const start = this.room.script.scene ? gmMsgs.findIndex((m) => m.id === this.room.script.scene) : -1
    const pool = (start >= 0 ? gmMsgs.slice(start) : gmMsgs.slice(-2)).reverse()
    const seen = new Set<string>()
    const out: Opt[] = []
    for (const msg of pool) for (const c of msg.choices ?? []) {
      const rec = this.room.choiceActions[c.id]
      if (!rec || msg.used?.includes(c.id)) continue
      const k = JSON.stringify(rec.action)
      if (seen.has(k)) continue
      seen.add(k)
      const o = { msg, c, action: rec.action }
      if (this.refused.get(this.key(o)) === this.st.day) continue
      out.push(o)
    }
    return out
  }
  private press(o: Opt): true {
    const key = this.key(o)
    this.note(`«${o.c.label}»`)
    this.pressed.set(key, (this.pressed.get(key) ?? 0) + 1)
    try { this.gm.choose(this.room, this.player.id, o.msg.id, o.c.id) } catch (e) {
      if (!isGameError(e)) throw e
      this.refuse(key, e.message)
      return true
    }
    if (!o.msg.used?.includes(o.c.id)) this.refuse(key, [...this.room.chat].reverse().find((m) => m.from === 'gm')?.text ?? '')
    this.scan()
    return true
  }
  /** Решение по необязательной кнопке — один раз за партию */
  private decide(o: Opt, p: number | (() => boolean)): boolean {
    const key = this.key(o)
    if (!this.decided.has(key)) this.decided.set(key, typeof p === 'number' ? this.chance(p) : p())
    return this.decided.get(key)!
  }

  /** Новые реплики ведущего и записи журнала: сломанный текст — сбой */
  private scan(): void {
    const chat = this.room.chat
    const from = this.seenChat ? chat.findIndex((m) => m.id === this.seenChat) + 1 : 0
    for (const m of chat.slice(from)) {
      if (m.from !== 'gm') continue
      const bad = BAD_SAY.exec(m.text)
      if (bad) this.issue(`ведущий говорит «${bad[0]}»: ${m.text.replace(/\s+/g, ' ').slice(0, 140)}`)
      for (const c of m.choices ?? []) if (!c.label.replace(/^\S️?\s*/u, '').trim() || BAD_SAY.test(c.label)) this.issue(`кнопка со сломанной подписью: «${c.label}»`)
    }
    this.seenChat = chat.at(-1)?.id ?? ''
    const log = this.st.log
    for (const e of log.slice(Math.min(this.seenLog, log.length))) if (/undefined|NaN|\[object /.test(e.text)) this.issue(`журнал со сломанным текстом: ${e.text.slice(0, 140)}`)
    this.seenLog = log.length
  }

  // ---------- состояние партии ----------
  private healthy(): boolean {
    const a = this.alive
    return a.length > 0 && a.every(isConscious) && avg(a.map((h) => h.lives / h.maxLives)) >= 0.6
  }
  private weak(): boolean {
    const a = this.alive
    return a.some((h) => !isConscious(h)) || avg(a.map((h) => Math.max(0, h.lives) / h.maxLives)) < 0.4
  }
  /** Кому нужен отдых в трактире */
  private tired(): Hero[] { return this.alive.filter((h) => h.lives < h.maxLives * 0.85 || h.mana < h.maxMana * 0.6) }
  /** Есть кому отдыхать и чем платить (монеты в трактире делят поровну — giveCoins) */
  private canPayRest(): boolean { return this.tired().length > 0 && this.alive.reduce((s, h) => s + h.money, 0) >= 2 * this.alive.length }
  /** Поделить монеты поровну между живыми героями (у погибших кошелёк забирают) */
  private shareCoins(): void {
    const a = this.alive
    if (!a.length) return
    for (const d of this.st.heroes.filter((h) => h.status.dead && h.money > 0)) this.cmd('giveCoins', d.uid, a[0].uid, d.money)
    const share = Math.floor(a.reduce((s, h) => s + h.money, 0) / a.length)
    for (const rich of a) for (const poor of a) {
      const n = Math.min(rich.money - share, share - poor.money)
      if (rich !== poor && n >= 2) this.cmd('giveCoins', rich.uid, poor.uid, n)
    }
  }
  private level(): number { return avg(this.alive.map((h) => h.level)) }
  private power(): number { return this.awake.reduce((s, h) => s + h.level + 2, 0) + this.st.companions.length * 3 }

  /** Погибшие с прошлого шага и проверка состояния */
  private audit(): void {
    const s = this.st
    for (const h of s.heroes) {
      if (h.status.dead && !this.dead.has(h.uid)) {
        this.dead.add(h.uid)
        const last = [...s.log].reverse().find((e) => e.kind === 'death' || e.kind === 'damage')?.text ?? ''
        this.res.deaths.push({ hero: h.name, cls: h.classId, level: h.level, day: s.day, where: this.where(), cause: this.fight ? `бой: ${this.fight.foes}` : last.slice(0, 100) })
      }
      for (const [what, v] of [['жизни', h.lives], ['мана', h.mana], ['монеты', h.money], ['опыт', h.xp]] as const) if (!Number.isFinite(v)) this.issue(`${h.name}: ${what} — не число`)
      if (h.money < 0) this.issue(`${h.name}: монет меньше нуля (${h.money})`)
      if (h.lives > h.maxLives || h.mana > h.maxMana) this.issue(`${h.name}: жизни или мана выше предела`)
      for (const [slot, uid] of Object.entries(h.equipment)) if (uid && !h.inventory.some((e) => e.uid === uid)) this.issue(`${h.name}: в слоте ${slot} вещь, которой нет в мешке`)
    }
    if (s.locationId && s.room != null && s.room > 0 && !idx.locationById.get(s.locationId)?.paragraphs.some((p) => p.n === s.room)) this.issue(`партия в помещении ${s.room}, которого нет в локации`)
  }

  // ---------- бой ----------
  private fightStep(): void {
    const c = this.st.combat!
    if (this.fight?.combat !== c) {
      const count = new Map<string, number>()
      for (const m of c.monsters) count.set(m.monsterId, (count.get(m.monsterId) ?? 0) + 1)
      this.fight = { combat: c, where: this.where(), level: this.level(), foes: [...count].map(([id, n]) => `${idx.monsterById.get(id)?.name ?? id}${n > 1 ? ` ×${n}` : ''}`).join(', ') }
      this.note(`бой: ${this.fight.foes}`)
    }
    if (c.finished) {
      const f = this.fight
      const taker = this.alive[0]
      if (c.finished === 'victory' && taker) for (const it of [...(c.loot ?? [])]) this.cmd('takeLoot', taker.uid, it.uid)
      this.res.fights.push({ where: f.where, foes: f.foes, outcome: c.finished, rounds: c.round, day: this.st.day, level: f.level })
      this.lastFight = { where: f.where, outcome: c.finished }
      if (c.finished !== 'victory') this.avoid.add(f.where)
      this.fight = null
      this.cmd('endCombat')
      return
    }
    const sig = () => JSON.stringify([c.round, c.phase, c.turn, c.acted, c.escaped, c.extraActions, c.finished ?? '', c.monsters.map((m) => [m.lives, m.dead, m.fled]), this.st.heroes.map((h) => [h.lives, h.mana])])
    if (c.turn === 'monsters') { this.cmd('monstersAct'); return }
    const h = this.st.heroes.find((x) => isActive(x) && !c.acted.includes(x.uid) && !c.escaped.includes(x.uid))
    if (!h) { this.cmd('endHeroesTurn'); return }
    const before = sig()
    this.heroAct(c, h)
    if (sig() !== before) return
    // действие не прошло (нечем стрелять, цель пропала) — герой пропускает ход, иначе раунд не кончится
    this.cmd('skip', h.uid)
    if (sig() !== before) return
    this.cmd('endHeroesTurn')
    if (sig() === before) { this.issue('бой завис: ни ход героя, ни конец хода ничего не меняют'); this.cmd('abortCombat'); this.fight = null }
  }

  private heroAct(c: CombatState, h: Hero): void {
    const foes = aliveMonsters(c)
    if (!foes.length) { this.cmd('skip', h.uid); return }
    // бегство: напролом — всегда; остальные — когда бой проигран
    const fighters = this.st.heroes.filter((x) => isConscious(x) && !c.escaped.includes(x.uid))
    const lives = fighters.reduce((s, x) => s + x.lives, 0), max = fighters.reduce((s, x) => s + x.maxLives, 0)
    const left = foes.reduce((s, m) => s + Math.max(1, m.lives), 0)
    const down = this.alive.length - fighters.length - c.escaped.length
    const brink = this.policy === 'cautious' ? 0.5 : 0.35
    // при встрече игрокам называют уровень монстра (стр. 18): заведомо сильного противника не ждут
    const threat = foes.reduce((s, m) => s + m.level + 1, 0)
    const hopeless = this.policy !== 'rusher' && threat > this.power() * Math.max(1, this.t.fight) * 1.6
    // бой, в котором никто ни в кого не может попасть (защита 19 против к18), бросают
    const stalemate = c.round > STALEMATE
    const losing = c.escaped.length > 0 || hopeless || stalemate || ((down > 0 || lives < max * brink) && left > fighters.length * 6)
    if (losing) { this.cmd('flee', h.uid); return }
    if (this.castInFight(c, h)) return
    const target = [...foes].sort((a, b) => a.lives - b.lives)[0]
    const ws = heroWeapons(h, idx)
    if (c.phase === 'ranged') {
      const w = ws.find((x) => x.ranged && (!x.needsAmmo || x.ammoEntry) && (x.ammoLeft ?? 1) > 0)
      if (w) this.cmd('attack', h.uid, w.slot, target.uid)
      else this.cmd('skip', h.uid)
      return
    }
    const melee = ws.filter((x) => !x.ranged).sort((a, b) => weaponPower(b) - weaponPower(a))[0]
    this.cmd('attack', h.uid, melee?.slot ?? 'unarmed', target.uid)
  }

  private castInFight(c: CombatState, h: Hero): boolean {
    if (!h.maxMana || h.mana <= 0) return false
    const book = h.spellbook.map((id) => idx.spell(id))
    // лечение: кто-то из своих при смерти
    const heal = book.find((s) => s.effect.type === 'heal' && s.caster === 'priest')
    const hurt = this.alive.filter((x) => x.lives < x.maxLives * 0.4).sort((a, b) => a.lives - b.lives)[0]
    if (heal && hurt) {
      const param = Math.min(h.mana, hurt.maxLives - hurt.lives)
      if (param > 0 && !canCast(h, heal, idx, param)) return this.cast(h.uid, heal.id, { targetHeroUid: hurt.uid, param })
    }
    // урон: самое сильное заклинание, на которое хватает маны
    const foes = aliveMonsters(c)
    const dmg = book.filter((s) => s.effect.type === 'damage').sort((a, b) => b.level - a.level)
    for (const s of dmg) {
      const param = /стрел/.test(s.costFormula ?? '') ? Math.min(3, h.mana) : undefined
      if (canCast(h, s, idx, param)) continue
      const target = [...foes].sort((a, b) => b.lives - a.lives)[0]
      return this.cast(h.uid, s.id, { ...(needsMonsterTarget(s) ? { targetUid: target.uid } : {}), ...(param ? { param } : {}) })
    }
    return false
  }

  // ---------- между боями ----------
  /** Лист героя: новые заклинания, снаряжение, лечение, противоядие, бутылки. true — что-то сделано */
  private upkeep(): boolean {
    for (const h of this.alive) {
      if (h.pendingSpellPicks > 0) {
        const cls = idx.cls(h.classId)
        const rank = (s: Spell) => (s.effect.type === 'damage' ? 3 : ['heal', 'restore-all', 'resurrect', 'cure'].includes(s.effect.type) ? 2 : s.effect.type === 'manual' ? 0 : 1)
        const pool = idx.data.spells.filter((s) => s.caster === cls.caster && s.level <= h.level && !h.spellbook.includes(s.id)).sort((a, b) => rank(b) - rank(a) || b.level - a.level)
        if (pool.length && this.cmd('learnSpell', h.uid, pool[0].id)) return true
        // выбирать не из чего — выбор остаётся до следующего уровня
      }
      if (this.gearUp(h)) return true
    }
    // лечение жрецом
    for (const p of this.awake) {
      const heal = p.spellbook.map((id) => idx.spell(id)).find((s) => s.effect.type === 'heal' && s.caster === 'priest')
      const hurt = this.alive.filter((x) => x.lives < x.maxLives * 0.6).sort((a, b) => a.lives - b.lives)[0]
      if (!heal || !hurt || p.mana <= 0) continue
      const param = Math.min(p.mana, hurt.maxLives - hurt.lives)
      if (param > 0 && !canCast(p, heal, idx, param) && this.cast(p.uid, heal.id, { targetHeroUid: hurt.uid, param })) return true
    }
    for (const h of this.awake) {
      if (h.status.poison) {
        const owner = this.alive.find((x) => x.inventory.some((e) => e.kind === 'item' && e.ref === 'protivoyadie'))
        if (owner && this.refused.get(`antidote:${h.uid}`) !== this.st.day) {
          if (!this.cmd('useAntidote', owner.uid, h.uid)) this.refused.set(`antidote:${h.uid}`, this.st.day)
          return true
        }
      }
      // неизвестная бутылка — когда плохо: может вылечить, может убить
      const bottle = h.inventory.find((e) => e.kind === 'bottle')
      if (bottle && h.lives < h.maxLives * 0.5) {
        const k = `drink:${bottle.uid}:${bottle.qty}`
        if (!this.decided.has(k)) this.decided.set(k, this.chance(this.t.drink))
        if (this.decided.get(k) && !this.tried.has(k)) { this.tried.add(k); this.note(`${h.name} пьёт бутылку`); this.cmd('drink', h.uid, bottle.uid); return true }
      }
    }
    return false
  }

  /** Надеть лучшее из мешка: доспех по защите, оружие по урону, артефакты — что наденется */
  private gearUp(h: Hero): boolean {
    const sig = h.inventory.map((e) => `${e.kind}:${e.ref}:${e.qty}`).join(',')
    if (this.gearSig.get(h.uid) === sig) return false
    this.gearSig.set(h.uid, sig)
    const worn = new Set(Object.values(h.equipment))
    const of = (slot: keyof Hero['equipment']) => h.inventory.find((e) => e.uid === h.equipment[slot])
    const wpn = (ref: string) => weaponPower(idx.weapon(ref))
    let changed = false
    for (const e of h.inventory) {
      if (worn.has(e.uid) || this.tried.has(`${h.uid}:${e.kind}:${e.ref}`)) continue
      let better = false
      if (e.kind === 'armor') {
        const a = idx.armor(e.ref)
        const cur = of(a.slot as keyof Hero['equipment'])
        better = a.slot === 'body' ? (a.defense ?? 0) > (cur?.kind === 'armor' ? idx.armor(cur.ref).defense ?? 0 : 9) : !cur
      } else if (e.kind === 'weapon') {
        const w = idx.weapon(e.ref)
        if (w.group === 'ammo' || !w.attacks || !shopFit(h, 'weapon', e.ref, idx).ok) continue
        const cur = of(w.ranged ? 'ranged' : 'rightHand')
        better = !cur || (cur.kind === 'weapon' && wpn(e.ref) > wpn(cur.ref))
      } else if (e.kind === 'artifact') better = true
      if (!better) continue
      this.tried.add(`${h.uid}:${e.kind}:${e.ref}`)
      try { this.room.session().equipItem(h.uid, e.uid); changed = true; this.note(`${h.name} надевает ${e.ref}`) } catch (err) { if (!isGameError(err) && !(err instanceof Error)) throw err }
    }
    return changed
  }

  /** Трактир и лавка локации: отдых, продажа трофеев, замена павших, покупки. true — что-то сделано */
  private town(locId: string): boolean {
    const sv = SERVICES[locId] ?? []
    const s = this.st
    if (sv.length && this.sharedAt !== `${locId}:${s.day}`) { this.sharedAt = `${locId}:${s.day}`; this.shareCoins() }
    if (sv.includes('tavern') && this.restAt !== `${locId}:${s.day}` && this.canPayRest()) {
      const days = Math.max(1, Math.min(10, ...this.alive.map((h) => Math.floor(h.money / 2)).filter((d) => d > 0), Math.max(...this.tired().map((h) => Math.ceil(Math.max(h.maxLives - h.lives, h.maxMana - h.mana) / 5)))))
      this.note(`отдых ${days} сут.`)
      this.cmd('restAll', days)
      this.restAt = `${locId}:${s.day}`
      return true
    }
    if (sv.includes('shop') && this.shopAt !== `${locId}:${s.day}`) {
      this.shopAt = `${locId}:${s.day}`
      this.recruit()
      this.shopping()
      return true
    }
    return false
  }

  /** Погибшего заменяет новый герой того же класса (docs/DECISIONS.md) */
  private recruit(): void {
    for (const d of this.st.heroes.filter((h) => h.status.dead)) {
      const name = this.pick(NAMES[d.classId] ?? ['Новичок'])
      this.cmd('removeHero', d.uid)
      if (!this.cmd('addHero', `${name} ${this.res.recruits + 2}`, d.classId)) continue
      const h = this.last as Hero
      this.player.heroUids = this.st.heroes.map((x) => x.uid)
      this.res.recruits++
      this.note(`новый герой: ${h.name}`)
    }
  }

  private shopping(): void {
    const armor = idx.data.armor.filter((a) => a.price > 0)
    const weapons = idx.data.weapons.filter((w) => w.price > 0 && w.attacks)
    for (const h of this.alive) {
      // трофеи и лишнее оружие — на продажу
      const worn = new Set(Object.values(h.equipment))
      for (const e of [...h.inventory]) {
        const spare = e.kind === 'trophy' || ((e.kind === 'weapon' || e.kind === 'armor') && !worn.has(e.uid) && !(e.kind === 'weapon' && ['ammo', 'dart'].includes(idx.weapon(e.ref).group)))
        if (spare) this.cmd('sellItem', h.uid, e.uid, e.qty)
      }
      const reserve = 6
      const buy = (kind: 'weapon' | 'armor' | 'item', ref: string, price: number, qty = 1) => qty > 0 && h.money - price * qty >= reserve && this.cmd('buyItem', h.uid, kind, ref, qty)
      const of = (slot: keyof Hero['equipment']) => h.inventory.find((e) => e.uid === h.equipment[slot])
      // стрелы — тому, у кого лук или арбалет
      const bow = of('ranged')
      if (bow?.kind === 'weapon' && ['bow', 'crossbow'].includes(idx.weapon(bow.ref).group)) {
        const have = h.inventory.filter((e) => e.kind === 'weapon' && idx.weapon(e.ref).group === 'ammo').reduce((n, e) => n + e.qty, 0)
        if (have < 12) buy('weapon', 'strela', 1, Math.min(12 - have, Math.max(0, h.money - reserve)))
      }
      // доспех — лучший по карману
      const body = of('body')
      const curDef = body?.kind === 'armor' ? idx.armor(body.ref).defense ?? 9 : 9
      const bestArmor = armor.filter((a) => a.slot === 'body' && (a.defense ?? 0) > curDef && a.price <= h.money - reserve).sort((a, b) => (b.defense ?? 0) - (a.defense ?? 0))[0]
      if (bestArmor) buy('armor', bestArmor.id, bestArmor.price)
      // оружие ближнего боя — лучшее по карману из разрешённого классу (у классов «в одной руке» — не двуручное)
      const hand = of('rightHand')
      const cur = hand?.kind === 'weapon' ? weaponPower(idx.weapon(hand.ref)) : hand ? 99 : 1.5
      const oneHand = !!idx.cls(h.classId).oneHandOnly || !!of('shield')
      const bestWeapon = weapons.filter((w) => !w.ranged && w.group !== 'dart' && shopFit(h, 'weapon', w.id, idx).ok && !(oneHand && w.hand === 'two') && weaponPower(w) > cur && w.price <= h.money - reserve).sort((a, b) => weaponPower(b) - weaponPower(a))[0]
      if (bestWeapon && buy('weapon', bestWeapon.id, bestWeapon.price)) {
        const e = h.inventory.find((x) => x.kind === 'weapon' && x.ref === bestWeapon.id)
        try { if (e && h.equipment.rightHand !== e.uid) this.room.session().equipItem(h.uid, e.uid, 'rightHand') } catch (err) { if (!(err instanceof Error)) throw err }
      }
      for (const a of armor.filter((x) => x.slot !== 'body')) {
        if (of(a.slot as keyof Hero['equipment'])) continue
        const right = of('rightHand')
        if (a.slot === 'shield' && right?.kind === 'weapon' && idx.weapon(right.ref).hand === 'two') continue
        buy('armor', a.id, a.price)
      }
      if (h.money > 60 && !this.alive.some((x) => x.inventory.some((e) => e.kind === 'item' && e.ref === 'protivoyadie'))) buy('item', 'protivoyadie', 10)
    }
    this.note('лавка')
  }

  // ---------- сцена: помещение или встреча в пути ----------
  /** Одно действие в сцене; false — делать здесь больше нечего */
  private sceneStep(): boolean {
    const opts = this.options()
    const of = (...ts: ScriptAction['t'][]) => opts.filter((o) => ts.includes(o.action.t))
    const t = this.t
    const must = of('effects', 'penalty')[0]
    if (must) return this.press(must)
    const duel = of('duel')[0]
    if (duel && this.st.locationId === CASTLE) {
      const fountain = of('fountain')[0]
      if (this.awake.length && (!fountain || !this.weak())) { this.res.duels++; return this.press(duel) }
      if (fountain) return this.press(fountain)
      return false
    }
    const take = of('coins', 'bottle', 'artifact', 'scroll', 'item', 'pass')[0]
    if (take) return this.press(take)
    for (const o of of('roll')) {
      const many = /на каждый/.test(o.c.label)
      if ((this.pressed.get(this.key(o)) ?? 0) < (many ? this.alive.length : 1)) return this.press(o)
    }
    // что встреча в пути требует по правилам (src/game/tree.ts, unresolved)
    const road = this.roadScene()
    const tree = road != null ? treeAt('doroga', road) : undefined
    const hold = road != null && tree ? unresolved(tree, `doroga:${road}`, this.st.claimed ?? []) : null
    const luck = of('luck')
    if (hold === 'luck' && luck[0]) return this.press(luck[0])
    const search = of('search')[0]
    if (search) return this.press(search)
    // необязательное — в случайном порядке, каждое решается один раз
    const optional = of('luck', 'node', 'fight', 'game', 'buy', 'pay', 'fountain').sort(() => this.random() - 0.5)
    for (const o of optional) {
      const a = o.action
      if (a.t === 'luck' && this.decide(o, t.luck)) return this.press(o)
      if (a.t === 'node') {
        const node = treeAt(a.loc, a.n) && findNode(treeAt(a.loc, a.n)!, a.id)
        if (node?.bars) {
          const threat = (node.hints?.monsters ?? []).reduce((s, m) => s + (node.hints?.monsterCounts?.[m] ?? 1) * ((idx.monsterById.get(m)?.level ?? 1) + 1), 0)
          if (this.healthy() && (this.policy === 'rusher' || threat <= this.power() * t.fight * 1.5)) return this.press(o)
          continue
        }
        const label = o.c.label
        const p = FIGHT_WORDS.test(label) ? (this.healthy() ? t.choice * 0.6 : 0) : PAY_WORDS.test(label) ? t.pay : t.choice
        if (this.decide(o, p)) return this.press(o)
      }
      if (a.t === 'fight') {
        const threat = a.specs.reduce((s, x) => s + x.count * ((idx.monsterById.get(x.monsterId)?.level ?? 1) + 1), 0)
        // противник стоит на пути: без победы вглубь не пройти — на такой бой идут охотнее и не один раз
        const barred = this.room.session().guardsHere().some((g) => a.specs.some((x) => x.monsterId === g.id))
        if (barred) {
          const tries = this.pressed.get(this.key(o)) ?? 0
          if (this.healthy() && tries < 2 && (this.policy === 'rusher' || threat <= this.power() * t.fight * 1.5)) return this.press(o)
          continue
        }
        // проигранный или брошенный бой снова не начинаем
        const lost = this.avoid.has(this.where())
        if (!lost && this.healthy() && this.decide(o, () => threat <= this.power() * t.fight)) return this.press(o)
      }
      if (a.t === 'game' && (this.pressed.get(this.key(o)) ?? 0) < 2 && this.decide(o, t.game)) return this.press(o)
      if (a.t === 'buy' && this.decide(o, () => this.chance(t.pay) && (this.awake[0]?.money ?? 0) >= a.price + 10)) return this.press(o)
      if (a.t === 'pay' && this.decide(o, () => this.chance(t.pay) && (this.awake[0]?.money ?? 0) >= a.amount + 10)) return this.press(o)
      if (a.t === 'fountain' && this.alive.some((h) => h.lives < h.maxLives * 0.7)) return this.press(o)
    }
    if (hold && road != null) {
      // встреча не отпускает, а разыграть её нечем — тупик разметки или ведущего
      this.issue(`встреча в пути § ${road} не отпускает («${hold}»), а кнопки для этого нет`)
      this.room.script = { ...this.room.script, locationId: null, n: null }
    }
    return false
  }

  // ---------- локация ----------
  private locationStep(): void {
    const s = this.st
    const locId = s.locationId!
    if (this.town(locId)) return
    if (this.sceneStep()) return
    const tavernHere = (SERVICES[locId] ?? []).includes('tavern')
    // слабая партия уходит отдыхать (если трактир здесь и есть чем платить — town() уже отдохнул)
    if (this.weak() && !(tavernHere && this.canPayRest()) && locId !== CASTLE && this.policy !== 'rusher' && this.restTarget()) {
      this.retreat(locId)
      this.leave('слаба')
      return
    }
    if (this.policy === 'rusher' && locId !== CASTLE) { this.leave('дальше в путь'); return }
    const next = this.nextRoom(locId)
    if (next == null) {
      const barred = this.room.session().guardsHere()
      if (locId === CASTLE && !s.victory) {
        // до мага не дошли (или дуэль сегодня не выиграть): уходим набираться сил
        this.res.castleFails++
        this.res.stoppedAt.push(barred.length ? `${this.where()} (${barred.map((g) => idx.monster(g.id).name).join(', ')})` : this.where())
        this.castleReady = false
        this.castleLevel = Math.floor(this.level()) + 1
        this.castleAway = s.day
        if (this.res.castleFails >= CASTLE_TRIES) { this.res.outcome = 'gaveup'; this.over = true; return }
        this.leave('замок не по силам')
        return
      }
      // путь вглубь закрыт стражем — локация пройдена не вся: вернёмся, когда подрастём
      if (barred.length) { this.res.barredAt.push(`${this.where()} (${barred.map((g) => idx.monster(g.id).name).join(', ')})`); this.retreat(locId) } else this.done.add(locId)
      this.leave(barred.length ? 'дальше не пускают' : 'пройдена')
      return
    }
    if (this.lastFight?.where === this.where() && this.lastFight.outcome !== 'victory' && !(s.visited[locId] ?? []).includes(next)) this.res.passedBy++
    this.note(`→ ${next}`)
    try { this.gm.goRoom(this.room, next, this.player.id) } catch (e) { if (!isGameError(e)) throw e; this.refuse(`room:${locId}:${next}`, e.message) }
    this.scan()
    // ведущий не пустил (книга увела в другое помещение) — в этот заход сюда больше не ходим
    if (s.locationId === locId && s.room !== next && !s.combat) this.blocked.add(`${locId}:${next}`)
  }
  /** Партию прогнали из локации: вернётся, когда подрастёт на уровень; после трёх уходов — больше не вернётся */
  private retreat(locId: string): void {
    const n = (this.retreats.get(locId) ?? 0) + 1
    this.retreats.set(locId, n)
    this.notBefore.set(locId, Math.floor(this.level()) + 1)
    if (n >= 3) this.done.add(locId)
  }
  /** помещения, куда в этот заход не пустили */
  private blocked = new Set<string>()
  /** день, когда партия ушла из замка ни с чем: вернётся не раньше следующего */
  private castleAway = 0

  /** Куда идти по плану: непройденное соседнее помещение, иначе пройденное, из которого есть непройденный выход */
  private nextRoom(locId: string): number | null {
    const s = this.st
    const visited = s.visited[locId] ?? []
    const plan = idx.planById.get(locId)
    const ok = (n: number) => !visited.includes(n) && !this.blocked.has(`${locId}:${n}`)
    if (!plan) {
      const left = idx.locationById.get(locId)!.paragraphs.map((p) => p.n).filter(ok)
      return left.length ? left[0] : null
    }
    // мимо тех, кто стоит на пути, вглубь не пройти (GameSession.roomBlocked)
    const barred = this.room.session().guardsHere().length > 0
    const here = barred ? [] : exitsFrom(plan, s.room, s.secrets).map((e) => e.to).filter(ok)
    if (here.length) return this.pick(here)
    const frontier = visited.filter((r) => r !== s.room && !this.avoid.has(`${locId}:${r}`) && exitsFrom(plan, r, s.secrets).some((e) => ok(e.to)))
    return frontier.length ? this.pick(frontier) : null
  }

  private leave(why: string): void {
    this.note(`уходим: ${why}`)
    // словами, как игрок за столом; не понял — кнопкой экрана локации
    this.gm.handle(this.room, [], [{ author: this.player.name, text: 'покидаем локацию', playerId: this.player.id }])
    this.scan()
    if (this.st.locationId) {
      const o = this.options().find((x) => x.action.t === 'leave')
      if (o) this.press(o)
      if (this.st.locationId) { this.issue('ведущий не понял «покидаем локацию»'); this.cmd('leaveLocation') }
    }
  }

  // ---------- карта ----------
  private dist(to: string): number { return shortestRoute(this.world, this.st.worldNodeId!, to)?.days ?? Infinity }
  private nodeOf(locId: string) { return this.world.nodes.find((n) => n.locationId === locId) }

  /** Ближайший известный трактир, если есть чем платить */
  private restTarget(): string | null {
    if (!this.canPayRest()) return null
    const { known } = knownNodes(this.world, this.st)
    const taverns = this.world.nodes.filter((n) => n.locationId && known.has(n.id) && (SERVICES[n.locationId] ?? []).includes('tavern') && !this.st.ruined?.includes(n.locationId))
    return taverns.sort((a, b) => this.dist(a.id) - this.dist(b.id))[0]?.id ?? null
  }

  private wantEnter(locId: string): boolean {
    if (this.st.ruined?.includes(locId)) return false
    const sv = SERVICES[locId] ?? []
    if (sv.includes('tavern') && (this.weak() || !this.healthy()) && this.canPayRest() && this.restAt !== `${locId}:${this.st.day}`) return true
    if (locId === CASTLE) return (this.castleReady || this.policy === 'rusher') && this.castleAway !== this.st.day && !(this.weak() && this.canPayRest())
    if (this.policy === 'rusher') return false
    return !this.done.has(locId) && this.level() >= (this.notBefore.get(locId) ?? 0)
  }

  private worldStep(): void {
    const s = this.st
    if (this.roadScene() != null && this.sceneStep()) return
    const node = this.world.nodes.find((n) => n.id === s.worldNodeId)
    if (node?.locationId && !s.journey && this.wantEnter(node.locationId)) {
      this.note(`входим: ${node.locationId}`)
      if (!this.res.locations.includes(node.locationId)) this.res.locations.push(node.locationId)
      const prefix = `${node.locationId}:`
      for (const set of [this.avoid, this.blocked]) for (const k of [...set]) if (k.startsWith(prefix)) set.delete(k)
      for (const k of [...this.pressed.keys()]) if (k.startsWith(prefix) && k.includes('"t":"fight"')) this.pressed.delete(k)
      if (!this.cmd('enterLocation', node.locationId)) this.done.add(node.locationId)
      return
    }
    const to = this.destination()
    if (!to) { this.issue('идти некуда: на карте нет цели'); this.res.outcome = 'stuck'; this.over = true; return }
    this.note(`в путь: ${to}`)
    if (!this.cmd('travelTo', to)) { this.res.outcome = 'stuck'; this.over = true; this.issue(`путь к «${to}» отклонён`) }
    const met = this.roadScene()
    if (met != null) {
      this.res.road++
      for (const map of [this.decided, this.pressed, this.refused]) for (const k of [...map.keys()]) if (k.startsWith(`doroga:${met}|`)) map.delete(k)
      this.avoid.delete(`doroga:${met}`)
    }
  }
  private over = false

  /** Куда идти по карте */
  private destination(): string | null {
    const s = this.st
    const { known, seen } = knownNodes(this.world, s)
    const stops = this.world.nodes.filter((n) => known.has(n.id) && n.kind !== 'fork' && n.id !== s.worldNodeId)
    const near = <T extends { id: string }>(xs: T[]): T | undefined => [...xs].sort((a, b) => this.dist(a.id) - this.dist(b.id))[0]
    if (this.weak()) { const rest = this.restTarget(); if (rest && rest !== s.worldNodeId) return rest }
    const castle = this.nodeOf(CASTLE)!
    const toCastle = () => {
      if (known.has(castle.id)) return castle.id
      // замок ещё в тумане: к известной точке, от которой до него ближе всего (карта нарисована на крышке коробки)
      const d = (id: string) => shortestRoute(this.world, id, castle.id)?.days ?? Infinity
      return [...stops].sort((a, b) => d(a.id) - d(b.id))[0]?.id ?? null
    }
    // у ворот замка в день неудачи: отойти на клетку — завтра фонтан и силы будут снова
    const away = () => (s.worldNodeId === castle.id && this.castleAway === s.day ? near(stops)?.id ?? null : null)
    if (this.policy === 'rusher') return away() ?? toCastle()
    if (this.castleReady) return toCastle()
    const open = stops.filter((n) => n.locationId && n.locationId !== CASTLE && !this.done.has(n.locationId) && !s.ruined?.includes(n.locationId))
    // откуда прогнали — туда, когда подрастём; если больше идти некуда — срок снимается
    let todo = open.filter((n) => this.level() >= (this.notBefore.get(n.locationId!) ?? 0))
    if (!todo.length && open.length && !stops.some((n) => !seen.has(n.id))) { this.notBefore.clear(); todo = open }
    if (this.level() >= this.castleLevel || (!todo.length && !stops.some((n) => !seen.has(n.id)))) { this.castleReady = true; return away() ?? toCastle() }
    // перед новой дорогой — в трактир, если партия потрёпана
    if (todo.length) return near(todo)!.id
    return near(stops.filter((n) => !seen.has(n.id)))?.id ?? null
  }

  // ---------- партия ----------
  play(maxSteps: number, maxDays: number): CampaignResult {
    const r = this.res
    this.scan()
    const seen = new Set<string>()
    let idle = 0
    for (r.steps = 0; r.steps < maxSteps && !this.over; r.steps++) {
      const s = this.st
      if (s.victory) { r.outcome = 'victory'; break }
      if (!this.alive.length) { r.outcome = 'wiped'; break }
      if (s.day > maxDays) { r.outcome = 'timeout'; break }
      try {
        if (s.combat) this.fightStep()
        else if (this.upkeep()) { /* лист героя */ }
        else if (s.locationId) this.locationStep()
        else this.worldStep()
        this.audit()
      } catch (e) {
        const err = e as Error
        this.issue(`исключение ${err.name}: ${err.message} (${(err.stack ?? '').split('\n')[1]?.trim() ?? ''})`)
        r.outcome = 'stuck'
        break
      }
      const now = JSON.stringify([s.day, s.worldNodeId, s.locationId, s.room, s.claimed?.length, this.room.script.taken?.length, Object.values(s.visited).reduce((n, v) => n + v.length, 0), s.combat ? [s.combat.round, s.combat.turn, s.combat.acted.length, s.combat.monsters.map((m) => m.lives)] : 0, s.heroes.map((h) => [h.lives, h.mana, h.money, h.inventory.length, h.spellbook.length]), this.decided.size, this.done.size])
      idle = seen.has(now) ? idle + 1 : 0
      seen.add(now)
      if (idle > 200) { this.issue('тупик: 200 шагов подряд без нового состояния игры'); r.outcome = 'stuck'; break }
    }
    const s = this.st
    r.day = s.victory?.day ?? s.day
    r.where = this.where()
    r.levels = s.heroes.map((h) => h.level)
    r.money = s.heroes.reduce((n, h) => n + h.money, 0)
    r.rooms = Object.fromEntries(Object.entries(s.visited).filter(([id]) => id !== 'doroga').map(([id, v]) => [id, v.filter((n) => n > 0).length]))
    return r
  }
}

/** Одна партия от начала до конца */
export function playCampaign(seed: number, policy: Policy, maxSteps = 40000, maxDays = 600, rules: GameRules = {}): CampaignResult {
  return new Bot(seed, policy, rules).play(maxSteps, maxDays)
}

// ---------- отчёт ----------
const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : '—')
const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0 }
const top = (counts: Map<string, number>, n: number) => [...counts].sort((a, b) => b[1] - a[1]).slice(0, n)
const tally = (xs: string[]) => { const m = new Map<string, number>(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return m }
const placeName = (where: string) => {
  const [loc, n] = where.split(':')
  if (loc === 'карта') return 'на карте'
  return `${idx.locationById.get(loc)?.name ?? loc}${n && n !== 'вход' ? ` § ${n}` : ''}`
}

export function campaignReport(results: CampaignResult[], rules: GameRules = {}): string {
  const lines = ['# Прогон кампании ботом', '', `Партий: ${results.length}. Сбоев: ${new Set(results.flatMap((r) => r.issues.map((x) => x.split(' [')[0]))).size}.`, '']
  // настройки игры, с которыми шёл прогон (без строки — все по умолчанию)
  const set = RULE_OPTIONS.filter((o) => rules[o.id] !== undefined).map((o) => `«${o.title}» — ${rules[o.id] ? 'включено' : 'выключено'}`)
  if (set.length) lines.push(`Настройки игры: ${set.join('; ')}.`, '')
  lines.push('| Манера | Партий | Победа | Все погибли | Отступились | Тупик | Предел | День победы (медиана) | Уровень в конце | Боёв | Поражений | Смертей | Новых героев |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const p of POLICIES) {
    const rs = results.filter((r) => r.policy === p)
    if (!rs.length) continue
    const n = (o: CampaignResult['outcome']) => rs.filter((r) => r.outcome === o).length
    const fights = rs.flatMap((r) => r.fights)
    lines.push(`| ${POLICY_NAME[p]} | ${rs.length} | ${pct(n('victory'), rs.length)} | ${pct(n('wiped'), rs.length)} | ${pct(n('gaveup'), rs.length)} | ${n('stuck')} | ${n('timeout')} | ${median(rs.filter((r) => r.outcome === 'victory').map((r) => r.day)) || '—'} | ${avg(rs.flatMap((r) => r.levels)).toFixed(1)} | ${(fights.length / rs.length).toFixed(1)} | ${pct(fights.filter((f) => f.outcome === 'defeat').length, fights.length)} | ${(rs.reduce((s, r) => s + r.deaths.length, 0) / rs.length).toFixed(1)} | ${(rs.reduce((s, r) => s + r.recruits, 0) / rs.length).toFixed(1)} |`)
  }
  lines.push('')
  for (const p of POLICIES) {
    const rs = results.filter((r) => r.policy === p)
    if (!rs.length) continue
    lines.push(`## ${POLICY_NAME[p]}`, '')
    const wins = rs.filter((r) => r.outcome === 'victory')
    if (wins.length) {
      const clean = wins.filter((r) => !r.fights.some((f) => f.outcome === 'defeat') && !r.deaths.length)
      lines.push(`- Победы: ${wins.length} из ${rs.length}; без единого поражения и смерти — ${clean.length}. Дни победы: от ${Math.min(...wins.map((r) => r.day))} до ${Math.max(...wins.map((r) => r.day))}. Попыток дуэли на победу: ${avg(wins.map((r) => r.duels)).toFixed(1)}. Средний уровень победителей: ${avg(wins.flatMap((r) => r.levels)).toFixed(1)}.`)
    }
    lines.push(`- Пройдено помещений за партию: ${avg(rs.map((r) => Object.values(r.rooms).reduce((a, b) => a + b, 0))).toFixed(0)}; локаций — ${avg(rs.map((r) => r.locations.length)).toFixed(1)}; встреч в пути — ${avg(rs.map((r) => r.road)).toFixed(1)}; монет в конце — ${avg(rs.map((r) => r.money)).toFixed(0)}.`)
    const passed = rs.reduce((s, r) => s + r.passedBy, 0)
    if (passed) lines.push(`- Необязательный бой (по кнопке) не выигран, и партия пошла из помещения дальше: ${passed} раз (${(passed / rs.length).toFixed(1)} за партию).`)
    const deaths = rs.flatMap((r) => r.deaths)
    if (deaths.length) {
      lines.push(`- Где гибнут герои (всего ${deaths.length}): ${top(tally(deaths.map((d) => placeName(d.where))), 8).map(([k, v]) => `${k} — ${v}`).join('; ')}.`)
      lines.push(`- От чего: ${top(tally(deaths.map((d) => (/помочь павшим некому/.test(d.cause) ? 'полегли все, и помочь было некому' : d.cause.replace(/ ×\d+/g, '').replace(/^бой: /, 'бой — ').replace(/^.*: жизни \d+ → -10\.$/, 'смерть по тексту книги')))), 8).map(([k, v]) => `${k} — ${v}`).join('; ')}.`)
    }
    const lost = rs.flatMap((r) => r.fights).filter((f) => f.outcome === 'defeat')
    if (lost.length) lines.push(`- Проигранные бои (всего ${lost.length}): ${top(tally(lost.map((f) => `${placeName(f.where)} (${f.foes})`)), 8).map(([k, v]) => `${k} — ${v}`).join('; ')}.`)
    const barred = rs.flatMap((r) => r.barredAt)
    if (barred.length) lines.push(`- Где партию не пустили вглубь локации, и она ушла (всего ${barred.length}): ${top(tally(barred.map((x) => { const [w, who] = x.split(' ('); return `${placeName(w)} (${who}` })), 12).map(([k, v]) => `${k} — ${v}`).join('; ')}.`)
    const stopped = rs.flatMap((r) => r.stoppedAt)
    if (stopped.length) lines.push(`- Где партию остановили в замке (уходов ни с чем: ${stopped.length}): ${top(tally(stopped.map((x) => { const [w, who] = x.split(' ('); return `${placeName(w)}${who ? ` (${who}` : ''}` })), 6).map(([k, v]) => `${k} — ${v}`).join('; ')}.`)
    const long = rs.flatMap((r) => r.fights).filter((f) => f.rounds > STALEMATE)
    if (long.length) lines.push(`- Затяжные бои (больше ${STALEMATE} раундов, стороны не могут попасть друг в друга — бот их бросает): ${long.length}; ${top(tally(long.map((f) => f.foes.replace(/ ×\d+/g, ''))), 6).map(([k, v]) => `${k} — ${v}`).join('; ')}.`)
    const ends = rs.filter((r) => r.outcome === 'wiped')
    if (ends.length) lines.push(`- Где партия погибла целиком: ${top(tally(ends.map((r) => placeName(r.where))), 6).map(([k, v]) => `${k} — ${v}`).join('; ')}.`)
    lines.push('')
  }
  const refusals = new Map<string, number>()
  for (const r of results) for (const [k, v] of Object.entries(r.refusals)) refusals.set(k, (refusals.get(k) ?? 0) + v)
  if (refusals.size) lines.push('## Отказы игры на действия бота', '', ...top(refusals, 15).map(([k, v]) => `- ${v} × ${k}`), '')
  const issues = new Map<string, string[]>()
  for (const r of results) for (const x of r.issues) issues.set(x.split(' [')[0], [...(issues.get(x.split(' [')[0]) ?? []), `${r.policy} #${r.seed}`])
  if (issues.size) {
    lines.push('## Сбои', '')
    for (const [what, who] of issues) {
      const full = results.flatMap((r) => r.issues).find((x) => x.split(' [')[0] === what)!
      lines.push(`- ${full} — партий: ${who.length} (${who.slice(0, 5).join(', ')}${who.length > 5 ? '…' : ''})`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const t = Date.now()
  const games = Number(process.argv[2]) || 30
  const which = process.argv.slice(3).filter((p): p is Policy => (POLICIES as string[]).includes(p))
  // настройка=on|off — прогон с изменённой настройкой игры
  const rules: GameRules = {}
  for (const a of process.argv.slice(3)) {
    const m = /^(\w+)=(on|off)$/.exec(a)
    const opt = m && RULE_OPTIONS.find((o) => o.id === m[1])
    if (m && opt) rules[opt.id] = m[2] === 'on'
  }
  const results: CampaignResult[] = []
  for (const p of which.length ? which : POLICIES) for (let seed = 1; seed <= games; seed++) results.push(playCampaign(seed, p, undefined, undefined, rules))
  const dir = new URL('./out/', import.meta.url)
  mkdirSync(dir, { recursive: true })
  writeFileSync(new URL('campaign.md', dir), campaignReport(results, rules))
  const n = (o: CampaignResult['outcome']) => results.filter((r) => r.outcome === o).length
  console.log(`Кампаний: ${results.length} за ${((Date.now() - t) / 1000).toFixed(1)} с. Побед: ${n('victory')}, партия погибла: ${n('wiped')}, отступились: ${n('gaveup')}, тупиков: ${n('stuck')}, предел: ${n('timeout')}. Сбоев: ${results.reduce((s, r) => s + r.issues.length, 0)}.`)
  console.log('Отчёт: tools/qa/out/campaign.md')
}
