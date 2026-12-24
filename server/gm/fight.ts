/**
 * Бой словами у сценарного ведущего: «бью гнолла», «стреляю из арбалета», «колдую магическую стрелу», «лечу Конана»,
 * «читаю свиток», «пью бутылку», «бежим», «сходимся вплотную», «ход монстров». Реплика разбирается на то, кто ходит (названный герой или следующий, кто
 * ещё не ходил; «бьём» — все герои игрока), чем (названное оружие или подходящее фазе боя) и в кого (названный противник
 * или первый живой). Ход выполняют те же команды партии, что и кнопки экрана «Бой»; ответ ведущего — записи журнала
 * боя, как их пишет движок. Чужим героем игрок не ходит — как и на экране (server/permissions.ts, роль owner).
 */
import { idx } from '@/data'
import type { Spell } from '@/types'
import type { CombatState, EquipSlot, Hero, MonsterInstance } from '@/engine/model'
import { heroWeapons, isActive, isConscious, type HandWeapon } from '@/engine/character'
import { aliveMonsters } from '@/engine/combat'
import { entryName } from '@/engine/inventory'
import { needsEntryTarget, needsHeroTarget, needsMonsterForm, needsMonsterTarget, needsParam, scrollProblem } from '@/engine/spells'
import { GameError } from '@/game/session'
import type { Room } from '../rooms'
import { FIGHT_WORDS, clauses } from './match'
import { RETREAT, WAIT, monsterNamed } from './talk'
import { spellReply } from './spell-replies'

const norm = (text: string) => text.toLowerCase().replace(/ё/g, 'е')
const B = '(?:^|[^а-я])'
const E = '(?![а-я])'

// ---------- слова боя (по строчной реплике без «ё») ----------
/** «Завершаем бой», «забираем трофеи»: закрыть оконченный бой */
const FINISH = new RegExp(`(?:заверш|заканчива|законч|оканчива|окончи|конча|кончи)\\S*\\s+(?:бой|битв|драк|схватк|сражен)|конец\\s+бо|бой\\s+(?:окончен|закончен|завершен)|трофе|добыч`)
const MELEE = new RegExp(`вплотную|${B}(?:сход|сойд|сближа|сблиз)\\S*|ближн\\S*\\s+бо|рукопашн`)
const END_TURN = new RegExp(`(?:заверш|заканчива|законч|конча|кончи)\\S*\\s+ход|конец\\s+хода|ход\\s+окончен|остальные\\s+(?:пропуска|жд|пас)\\S*|все\\s+пропуска\\S*`)
const MONSTERS = new RegExp(`ход\\s+(?:монстр|враг|противник|чудовищ)|(?:монстр|враг|противник)\\S*\\s+ход|пусть\\s+(?:ход|бь|атак|напада)\\S*|их\\s+ход|${B}(?:дальше|далее|продолжа\\S*|продолжи\\S*|следующ\\S*\\s+(?:ход|раунд))${E}`)
const FLEE = new RegExp(`${RETREAT.source}|${B}(?:бегу|бегут|бежит|бежать|убегу|убежать|удира\\S*|уд[ие]рем|спаса(?:юсь|емся|ется|йся|йтесь)|отступлю|отступи\\S*|отхо(?:жу|дим|дит)|уношу ноги)${E}|из\\s+боя`)
const SKIP = new RegExp(`${WAIT.source}|${B}(?:пропуска\\S*|пропущу|пропустим|пропустит|пас|пасую|пасуем)${E}|ничего\\s+не\\s+дела`)
const CAST = new RegExp(`колду|касту|заклин|заклят|произно|${B}чита\\S*\\s+(?:закл|свит)|${B}(?:молюсь|молимся|молится|магию|магией)${E}`)
/** «Пью бутылку», «выпей зелье»: питьё хода не занимает — как кнопка «Выпить» в листе героя */
const DRINK = new RegExp(`${B}(?:пью|пьет|пьем|пьют|пей|пейте|пить|выпью|выпьет|выпьем|выпьют|выпей|выпейте|выпить|выпива\\S*|отпива\\S*|отпей|отопь\\S*|глота\\S*|глотн\\S*|хлебн\\S*|отхлебн\\S*)${E}`)
const SCROLL = /свит/
/** «Лечу Конана», «исцеляю» — лечащее заклинание («плечо» — не лечение) */
const HEAL_WORDS = new RegExp(`${B}(?:леч|вылеч|подлеч|полеч|залеч|излеч|исцел)`)
const SHOOT = new RegExp(`${B}(?:стреля\\S*|стрельн\\S*|выстрел\\S*|пальн\\S*|мета(?:ю|ем|ет|ют|й|йте)|метн\\S*|кида(?:ю|ем|ет|ют|й|йте)|кин(?:у|ем|ет|ут|ь|ьте)|броса(?:ю|ем|ет|ют|й|йте)|брошу|бросим|бросит|швыря\\S*|швырн\\S*)${E}`)
const ATTACK = new RegExp(`${FIGHT_WORDS.source}|дерусь|дерется|${B}(?:бить|побить|бьет|бьют|побьем|руб(?:лю|ит|ят|им)|колю|колет|колем|режу|режет|режем|врежу|вмажу|луплю|лупит|лупим|тресн\\S*|ударю|ударит|ударим|ударя\\S*|убью|убьет|добью|добьет)${E}`)
const UNARMED = new RegExp(`кулак|голыми|${B}(?:руками|ногой|ногами|пинаю|пинком)${E}`)
const ALL = new RegExp(`${B}(?:все|всеми|всем|вместе|разом|каждый|остальные|партия|партией|отряд|отрядом|команда)${E}`)
const SELF = new RegExp(`${B}(?:себя|себе|сам|сама|меня|мне)${E}`)

export type FightIntent = 'finish' | 'melee' | 'endTurn' | 'flee' | 'skip' | 'drink' | 'cast' | 'attack' | 'monsters'

/** Что реплика значит в бою — по словам; заклинание, оружие или противник, названные без глагола, — в fightByWords */
export function fightIntent(text: string): FightIntent | null {
  const low = norm(text)
  if (FINISH.test(low)) return 'finish'
  if (MELEE.test(low)) return 'melee'
  if (END_TURN.test(low)) return 'endTurn'
  if (FLEE.test(low)) return 'flee'
  if (SKIP.test(low)) return 'skip'
  if (DRINK.test(low)) return 'drink'
  if (CAST.test(low) || HEAL_WORDS.test(low)) return 'cast'
  if (ATTACK.test(low) || SHOOT.test(low)) return 'attack'
  // «дальше», «продолжаем» — слабые слова: «бьём дальше» — удар, а не ход монстров
  if (MONSTERS.test(low)) return 'monsters'
  return null
}

/** Оконченный бой закрывают словами «завершаем бой», «забираем трофеи» */
export const finishWords = (text: string): boolean => FINISH.test(norm(text))

const VERBS: Partial<Record<FightIntent, RegExp[]>> = { attack: [ATTACK, SHOOT], flee: [FLEE], skip: [SKIP], cast: [CAST, HEAL_WORDS] }
/** «Бьём», «стреляем», «бежим», «атакуйте», «все» — ходят все герои игрока, а не один */
function everyone(low: string, intent: FightIntent): boolean {
  if (ALL.test(low)) return true
  const res = VERBS[intent] ?? []
  return low.split(/[^а-я]+/).some((w) => w.length >= 4 && /(?:[еи]м|[еи]мся|те)$/.test(w) && !/ием$/.test(w) && res.some((r) => r.test(w)))
}

/** Реплика боя по ходам: «Конан бьёт гнолла, Мерлин стреляет» — два хода; «Конан и Бильбо бьют гнолла», «Тук лечит
 *  Конана и Мерлина» — один: часть без своего действия относится к соседней */
export function fightClauses(text: string): string[] {
  const out: string[] = []
  let carry = ''
  for (const part of clauses(text)) {
    if (fightIntent(part)) { out.push(`${carry} ${part}`.trim()); carry = '' }
    else if (out.length) out[out.length - 1] += ` ${part}`
    else carry = `${carry} ${part}`.trim()
  }
  return out.length ? out : carry ? [carry] : []
}

// ---------- названия в реплике: герой, противник, оружие, заклинание ----------
const tokens = (text: string) => norm(text).split(/[^а-я0-9]+/).filter(Boolean)
/** Слова названия, по которым его узнают: без предлогов и номеров */
const nameWords = (name: string) => tokens(name).filter((w) => w.length >= 3 && !/^\d+$/.test(w))
/** То же слово в другом падеже: общее начало и короткие окончания («стрела» — «стрелу», «меч» — «мечом», но не
 *  «маг» — «магическую»). Основы из talk.ts здесь не годятся: они режут «стрела» до «стр» */
export function like(a: string, b: string): boolean {
  if (a === b) return true
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  const short = Math.min(a.length, b.length)
  const tail = short <= 3 ? 2 : 3
  return n >= 3 && n >= Math.min(4, short) && a.length - n <= tail && b.length - n <= tail
}
const has = (ts: string[], w: string) => ts.some((t) => like(t, w))

const heroWords = (h: Hero) => [...nameWords(h.name), ...nameWords(idx.cls(h.classId).name)]

/** Герои, названные в реплике: слово имени, которого нет у других героев («Тук», «Конана»), или класс («маг», «жрец»),
 *  если он в партии один и так не зовут никого из противников («бью Чёрного мага» — не про своего мага) */
export function heroesNamed(text: string, heroes: Hero[], foes: readonly string[] = []): Hero[] {
  const ts = tokens(text)
  const taken = foes.flatMap(nameWords)
  const all = heroes.map(heroWords)
  return heroes.filter((_, i) => all[i].some((w) => !has(taken, w) && !all.some((o, j) => j !== i && has(o, w)) && has(ts, w)))
}

const NUM_WORDS: [RegExp, number][] = [[/одн[уаой]\S*\s+(?:\S+\s+)?стрел/, 1], [/дв(?:е|умя)\s+(?:\S+\s+)?стрел/, 2], [/тр(?:и|емя)\s+(?:\S+\s+)?стрел/, 3]]
/** Число заклинания: «3 стрелы», «на 5», «две стрелы»; rest — реплика без него (оставшаяся цифра — номер противника) */
function paramIn(low: string): { n: number | null; rest: string } {
  const m = low.match(/(\d+)\s*(?:магическ\S*\s+)?(?:стрел|ман|жизн|очк)/) ?? low.match(/(?:^|\s)на\s+(\d+)(?=$|[\s.,!])/)
  if (m) return { n: Math.max(1, Number(m[1])), rest: low.replace(m[0], ' ') }
  const w = NUM_WORDS.find(([re]) => re.test(low))
  return { n: w ? w[1] : null, rest: low }
}

const ORDINALS = ['перв', 'втор', 'трет', 'четверт', 'пят', 'шест', 'седьм', 'восьм', 'девят']
/** «Гнолла 2», «второго гнолла» — номер одноимённого противника */
function ordinal(low: string): number | null {
  const d = low.match(/(?:^|[\s№#])(\d)(?:-?(?:го|му|й|ого|ому))?(?=$|[\s.,!])/)
  if (d) return Number(d[1])
  const i = ORDINALS.findIndex((o) => new RegExp(`${B}${o}(?:ый|ий|ой|ого|его|ому|ему|ым|им|ую|юю|ая|яя|ьего|ьему|ьим|ью|ья)${E}`).test(low))
  return i >= 0 ? i + 1 : null
}

/** Противник, названный в реплике: все слова имени («гнолла», «чёрного мага»); одноимённых различает номер. absent —
 *  назван монстр Бестиария, которого в этом бою нет; known — слова героев, их оружия и заклинаний: «маг колдует»,
 *  «бью мечом» — не про монстров «Маг» и «Меч» */
export function foeNamed(text: string, alive: MonsterInstance[], known: string[] = []): { target?: MonsterInstance; absent?: string } {
  const ts = tokens(text)
  let best: MonsterInstance[] = []
  let size = 0
  for (const m of alive) {
    const ns = nameWords(m.name)
    if (!ns.length || !ns.every((n) => has(ts, n))) continue
    if (ns.length > size) { best = [m]; size = ns.length } else if (ns.length === size) best.push(m)
  }
  if (best.length) {
    const n = ordinal(paramIn(norm(text)).rest)
    return { target: (n ? best.find((m) => (m.name.match(/ (\d+)$/)?.[1] ?? '1') === String(n)) : undefined) ?? best[0] }
  }
  const other = monsterNamed(ts.filter((t) => !has(known, t)).join(' '))
  return other ? { absent: idx.monster(other).name } : {}
}

/** Реплика из одних названий (и чисел: «две», «второго») — ход понятен и без глагола */
const onlyNames = (ts: string[], names: string[]) => ts.filter((t) => t.length >= 3 && !/^\d+$/.test(t)).every((t) => has(names, t) || /^(?:одн|дв[еу]|тр[ие])/.test(t) || ORDINALS.some((o) => t.startsWith(o)))

const ADJ = /(?:ий|ый|ой|ая|яя|ое|ее)$/
/** Оружие героя, названное в реплике: по существительному названия («мечом» — «меч короткий», «из арбалета») */
function weaponNamed(ts: string[], ws: HandWeapon[]): HandWeapon | null {
  let best: HandWeapon | null = null
  let top = 0
  for (const w of ws) {
    const words = nameWords(w.name)
    if (!words.some((x) => !ADJ.test(x) && has(ts, x))) continue
    const score = words.filter((x) => has(ts, x)).length
    if (score > top) { best = w; top = score }
  }
  return best
}

type Slot = EquipSlot | 'unarmed' | 'spell'
/** Готово ли оружие в этой фазе боя — как кнопки экрана «Бой»: на дистанции только метательное, вплотную — не лук */
const ready = (w: HandWeapon, c: CombatState) => !(w.needsAmmo && !w.ammoEntry) && (c.phase === 'ranged' ? w.ranged : !w.ranged || !!w.thrown)

/** Чем герой бьёт: названное оружие, иначе по фазе боя. far — на дистанции бить нечем; none — названного оружия у
 *  героя нет (wanted — оружие в реплике названо: оно есть у кого-то из героев игрока); why — другая причина словами */
function pickWeapon(h: Hero, c: CombatState, ts: string[], low: string, wanted: boolean): { slot: Slot } | { far: true } | { none: true } | { why: string } {
  const ws = heroWeapons(h, idx)
  const named = weaponNamed(ts, ws)
  if (!named && wanted) return { none: true }
  if (named) {
    if (ready(named, c)) return { slot: named.slot }
    if (named.needsAmmo && !named.ammoEntry) return { why: `${h.name}: стрелы кончились.` }
    return c.phase === 'ranged' ? { far: true } : { why: `${h.name}: противник вплотную — из лука уже не выстрелить.` }
  }
  if (c.phase === 'ranged') {
    const w = ws.find((x) => x.ranged && ready(x, c))
    return w ? { slot: w.slot } : { far: true }
  }
  if (SHOOT.test(low)) {
    const w = ws.find((x) => x.ranged && ready(x, c))
    return w ? { slot: w.slot } : { why: `${h.name}: противник вплотную — метнуть нечего.` }
  }
  if (UNARMED.test(low)) return { slot: 'unarmed' }
  // наколдованное оружие — первым: его и вызывали, чтобы им бить
  const melee = ws.filter((x) => !x.ranged)
  return { slot: (melee.find((x) => x.slot === 'spell') ?? melee[0])?.slot ?? 'unarmed' }
}

interface SpellPick { hero: Hero; spell: Spell; score: number; /** заклинание читают по свитку из мешка героя */ scrollUid?: string }
/** Заклинания из книг героев, названные в реплике: все слова названия («магическая стрела»); со словом колдовства —
 *  хватит и одного («колдую стрелу»); «лечу» — лечащее */
function spellsNamed(low: string, ts: string[], heroes: Hero[], verb: boolean): SpellPick[] {
  const heal = HEAL_WORDS.test(low)
  const out: SpellPick[] = []
  for (const hero of heroes) for (const id of hero.spellbook) {
    const spell = idx.spell(id)
    const ns = nameWords(spell.name)
    const hit = ns.filter((n) => has(ts, n)).length
    const score = ns.length && hit === ns.length ? 100 + hit : heal && spell.effect.type === 'heal' ? 50 : verb ? hit : 0
    if (score > 0) out.push({ hero, spell, score })
  }
  return out
}

/** Свитки в мешках героев: названные целиком («огненный шар») — всегда; со словом «свиток» — любой, а названный хоть
 *  одним словом — первее («читаю свиток шара») */
function scrollsNamed(ts: string[], heroes: Hero[], wanted: boolean): SpellPick[] {
  const out: SpellPick[] = []
  for (const hero of heroes) for (const e of hero.inventory) {
    if (e.kind !== 'scroll' || e.identified === false) continue
    const spell = idx.spell(e.ref)
    const ns = nameWords(spell.name)
    const hit = ns.filter((n) => has(ts, n)).length
    const score = ns.length && hit === ns.length ? 100 + hit : wanted ? 1 + hit : 0
    if (score > 0) out.push({ hero, spell, score, scrollUid: e.uid })
  }
  return out
}

// ---------- ход ----------
/** Запись журнала для чата: с точкой в конце */
const dot = (s: string) => (/[а-яёa-z0-9)]$/i.test(s) ? `${s}.` : s)

/** Чей ход и кто ещё не ходил — одной строкой */
export function fightStatus(room: Room): string {
  const c = room.state.combat!
  if (c.turn !== 'heroes') return `Раунд ${c.round}, ход монстров — скажите «ход монстров».`
  const left = room.state.heroes.filter((h) => isActive(h) && !c.acted.includes(h.uid) && !c.escaped.includes(h.uid))
  const far = c.phase === 'ranged' && left.length > 0 && !left.some((h) => heroWeapons(h, idx).some((w) => w.ranged && ready(w, c)))
  const who = left.length ? `ещё не ходили: ${left.map((h) => h.name).join(', ')}` : 'ходить некому — скажите «заканчиваем ход»'
  return `Раунд ${c.round}${c.phase === 'ranged' ? ', дистанция' : ''}, ход героев — ${who}.${far ? ' Стрелять им нечем: «сходимся вплотную» — и в ближний бой.' : ''}`
}

/** Бой решён, но не закрыт: итог и что сказать, чтобы идти дальше */
export function finishedLine(c: CombatState): string {
  const loot = c.finished === 'victory' ? c.loot?.length ?? 0 : 0
  const head = c.finished === 'victory' ? `Бой выигран.${loot ? ` На поле боя — трофеи (${loot}).` : ''}` : c.finished === 'fled' ? 'Партия вышла из боя.' : 'Бой проигран.'
  return `${head} Скажите «завершаем бой»${loot ? ' (трофеи заберёт ваш герой)' : ''} — или завершите его на экране «Бой».`
}

/** Чем кончается ответ ведущего о ходе: бой решён — итог, идёт — чей ход */
export const fightTail = (room: Room): string => (room.state.combat?.finished ? finishedLine(room.state.combat) : fightStatus(room))

/**
 * Ход боя, названный словами: что произошло — строками журнала боя (чей теперь ход, добавит fightTail); null — реплика
 * не про бой. Когда герои сходили, монстры ходят сами — как у живого ведущего.
 */
export function fightByWords(room: Room, text: string, playerId?: string): string[] | null {
  const c = room.state.combat
  if (!c || c.finished) return null
  const s = room.session()
  const heroes = room.state.heroes
  const low = norm(text)
  const ts = tokens(text)
  // чьими героями ходит игрок: своими и ничьими (владелец ушёл); без игрока (проверочный прогон) — любыми
  const owned = new Set([...room.players.values()].flatMap((p) => p.heroUids))
  const own = playerId ? room.players.get(playerId)?.heroUids ?? [] : null
  const may = (h: Hero) => !own || own.includes(h.uid) || !owned.has(h.uid)
  const pending = (h: Hero) => isActive(h) && !c.acted.includes(h.uid) && !c.escaped.includes(h.uid)
  const named = heroesNamed(text, heroes, aliveMonsters(c).map((m) => m.name))
  const mine = heroes.filter(may)

  // слова героев, их оружия и заклинаний
  const scrollSpells = (h: Hero) => h.inventory.filter((e) => e.kind === 'scroll' && e.identified !== false).map((e) => idx.spell(e.ref).name)
  const known = heroes.flatMap((h) => [...heroWords(h), ...heroWeapons(h, idx).flatMap((w) => nameWords(w.name)), ...h.spellbook.flatMap((id) => nameWords(idx.spell(id).name)), ...scrollSpells(h).flatMap(nameWords)])
  let intent = fightIntent(text)
  // без глагола ход ясен, только когда реплика — одни названия: «магическая стрела в гнолла», «мечом!», «гнолла 2»
  // («попробуем договориться с гноллом» — не удар)
  if (!intent && onlyNames(ts, [...known, ...aliveMonsters(c).flatMap((m) => nameWords(m.name))])) {
    if (spellsNamed(low, ts, mine, false).length) intent = 'cast'
    else if (mine.some((h) => weaponNamed(ts, heroWeapons(h, idx))) || foeNamed(text, aliveMonsters(c)).target) intent = 'attack'
  }
  if (!intent) return null

  const lines: string[] = []
  /** Команда партии; её записи журнала — в ответ (отметка раунда — нет: раунд называет fightStatus). Отказ движка
   *  («уже сходил») — тоже словами */
  const run = (fn: () => void): boolean => {
    const mark = room.state.log.at(-1)
    let ok = true
    try { fn() } catch (e) {
      if (!(e instanceof GameError) && !(e instanceof Error && e.name === 'GameError')) throw e
      lines.push(dot((e as Error).message))
      ok = false
    }
    const log = room.state.log
    lines.push(...log.slice(mark ? log.lastIndexOf(mark) + 1 : 0).map((x) => x.text).filter((x) => !/^— Раунд \d+ —$/.test(x)).map(dot))
    return ok
  }
  const monsters = () => {
    for (let i = 0; i < 3 && !c.finished && c.turn === 'monsters'; i++) {
      lines.push('Ход монстров.')
      if (!run(() => s.monstersAct())) break
    }
  }

  if (intent === 'finish') return ['Бой ещё не окончен.']
  if (intent === 'monsters') {
    if (c.turn !== 'monsters') return ['Сейчас ход героев.']
    monsters()
    return lines
  }
  if (intent === 'melee') {
    if (c.phase !== 'ranged') return ['Вы уже сошлись вплотную.']
    if (c.turn === 'heroes') run(() => s.toMelee())
    monsters()
    return lines
  }
  if (intent === 'endTurn') {
    if (c.turn === 'heroes') run(() => s.endHeroesTurn())
    monsters()
    return lines
  }

  if (intent === 'drink') {
    // питьё — не действие раунда: пить можно и в ход монстров, и уже сходившему герою
    const foreign = named.filter((h) => !may(h))
    if (foreign.length) lines.push(`${foreign.map((h) => h.name).join(', ')}: не ваш герой — им ходит его игрок.`)
    const asked = named.filter(may)
    if (named.length && !asked.length) return lines
    const bottles = (h: Hero) => h.inventory.filter((e) => e.kind === 'bottle')
    const hero = (asked.length ? asked : mine).find((h) => isConscious(h) && bottles(h).length)
    if (!hero) {
      lines.push(asked.length ? `${asked.map((h) => h.name).join(', ')}: ${asked.some((h) => bottles(h).length) ? 'пить не может' : 'бутылок нет'}.` : 'Бутылок у ваших героев, которые могут пить, нет.')
      return lines
    }
    // одинаковые с виду бутылки — одна строка: какую из них пить, игрок знать не может
    const kinds = [...new Map(bottles(hero).map((e) => [entryName(e, idx), e])).entries()]
    const n = ordinal(low)
    // «бутылку 5» — сначала бутылка с этой этикеткой, затем номер по списку
    const pick = kinds.length === 1 ? kinds[0] : n ? kinds.find(([, e]) => e.identified && e.ref === String(n)) ?? kinds[n - 1] : undefined
    if (!pick) {
      lines.push(`Какую бутылку? У героя ${hero.name}: ${kinds.map(([name], i) => `${i + 1}) ${name}`).join('; ')}. Скажите «пью вторую».`)
      return lines
    }
    run(() => s.drink(hero.uid, pick[1].uid))
    return lines
  }

  // ход героя: монстры ещё не сходили — сначала они
  monsters()
  if (c.finished) return lines
  const waiting = mine.filter(pending)
  const foreign = named.filter((h) => !may(h))
  if (foreign.length) lines.push(`${foreign.map((h) => h.name).join(', ')}: не ваш герой — им ходит его игрок.`)
  const byName = named.some(may)
  // названы только чужие герои — ход не делается
  if (named.length && !byName) return lines
  if (!waiting.length && !byName) {
    lines.push(mine.some((h) => isActive(h) && !c.escaped.includes(h.uid)) ? 'Ваши герои в этом раунде уже сходили.' : 'Ваши герои сейчас не могут действовать.')
    return lines
  }
  /** Цель: названный противник, иначе первый живой */
  const foe = (): MonsterInstance | undefined => foeNamed(text, aliveMonsters(c)).target ?? aliveMonsters(c)[0]
  const absent = foeNamed(text, aliveMonsters(c), known).absent
  const noFoe = () => `${absent}: такого противника в бою нет. Против вас: ${aliveMonsters(c).map((m) => m.name).join(', ')}.`

  if (intent === 'cast') {
    const verb = CAST.test(low)
    // «читаю свиток» — только свитки; иначе книга заклинаний, а свиток — когда заклинание названо целиком
    const byScroll = SCROLL.test(low)
    const picks = [...(byScroll ? [] : spellsNamed(low, ts, mine, verb)), ...scrollsNamed(ts, byName ? named.filter(may) : mine, byScroll)]
    // чьё заклинание: названного героя, затем того, кто ещё не ходил и может прочесть свиток; из его заклинаний —
    // названное точнее, а при равенстве — из книги (свиток пригодится потом)
    const unread = (p: SpellPick) => !!p.scrollUid && !!scrollProblem(p.hero, p.spell, idx)
    const rank = (p: SpellPick) => (named.includes(p.hero) ? 4 : 0) + (pending(p.hero) ? 2 : 0) + (unread(p) ? 0 : 1)
    picks.sort((a, b) => rank(b) - rank(a) || b.score - a.score || Number(!!a.scrollUid) - Number(!!b.scrollUid))
    const top = picks[0]
    if (!top && byScroll) {
      const asked = named.filter(may)
      lines.push(asked.length ? `${asked.map((h) => h.name).join(', ')}: свитков в мешке нет.` : 'Свитков у ваших героев нет.')
      return lines
    }
    if (!top) {
      const casters = (byName ? named.filter(may) : waiting).filter((h) => h.spellbook.length)
      lines.push(casters.length
        ? `Какое заклинание? ${casters.map((h) => `${h.name} (мана ${h.mana}/${h.maxMana}) знает: ${h.spellbook.map((id) => idx.spell(id).name).join(', ')}`).join('. ')}.`
        : HEAL_WORDS.test(low) && !verb ? 'Лечить некому: лечащих заклинаний у ваших героев, которые ещё не ходили, нет.' : 'Колдовать некому: заклинаний у ваших героев, которые ещё не ходили, нет.')
      return lines
    }
    // два свитка одного заклинания — не выбор
    const same = [...new Map(picks.filter((p) => p.hero === top.hero && p.score === top.score && !p.scrollUid === !top.scrollUid).map((p) => [p.spell.id, p])).values()]
    if (same.length > 1 && top.score < 100) {
      lines.push(top.scrollUid
        ? `Какой свиток? У героя ${top.hero.name}: ${same.map((p) => p.spell.name).join(', ')}.`
        : `Какое заклинание? ${top.hero.name} знает: ${same.map((p) => p.spell.name).join(', ')}.`)
      return lines
    }
    const { hero, spell } = top
    if (needsEntryTarget(spell) || needsMonsterForm(spell)) {
      lines.push(`«${spell.name}» — на экране «Бой»: этому заклинанию нужно выбрать ${needsEntryTarget(spell) ? 'предмет' : 'облик'}.`)
      return lines
    }
    const opts: { targetUid?: string; targetHeroUid?: string; param?: number; scrollUid?: string } = top.scrollUid ? { scrollUid: top.scrollUid } : {}
    if (needsMonsterTarget(spell)) {
      if (absent) { lines.push(noFoe()); return lines }
      opts.targetUid = foe()?.uid
    }
    if (needsHeroTarget(spell)) {
      const others = named.filter((h) => h !== hero)
      // без названной цели лечат того, кому хуже всех; прочее — на себя
      const worst = heroes.filter((h) => !h.status.dead && h.lives < h.maxLives).sort((a, b) => a.lives / a.maxLives - b.lives / b.maxLives)[0]
      const healing = ['heal', 'restore-all', 'cure'].includes(spell.effect.type)
      opts.targetHeroUid = (SELF.test(low) ? hero : others[0] ?? (healing ? worst : undefined) ?? hero).uid
    }
    if (needsParam(spell)) {
      const n = paramIn(low).n
      // «лечу Конана» без числа — сколько нужно и на сколько хватит маны; стрел — сколько можно
      if (n) opts.param = n
      else if (spell.effect.type === 'heal') opts.param = Math.max(1, hero.mana)
      else if (/стрел/.test(spell.costFormula ?? '')) opts.param = Math.min(3, Math.max(1, hero.mana))
      else { lines.push(`Сколько маны вложить в «${spell.name}»? Напишите число: «… на 3».`); return lines }
    }
    let cast = false
    run(() => { cast = s.cast(hero.uid, spell.id, opts).ok })
    // заклинание, которое движок не отыгрывает, — вердикт ведущего, как после кнопки
    if (cast && spell.effect.type === 'manual') lines.push(spellReply(room, { id: spell.id, name: spell.name, hero: hero.name }).text)
    monsters()
    return lines
  }

  const all = everyone(low, intent)
  if (intent === 'attack') {
    if (absent) { lines.push(noFoe()); return lines }
    // оружие названо («мечом», «из арбалета»): бьют те, у кого оно есть
    const wanted = mine.some((h) => weaponNamed(ts, heroWeapons(h, idx)))
    const weapon = (h: Hero) => pickWeapon(h, c, ts, low, wanted)
    // один герой: первый, кто может ударить сейчас; иначе тот, у кого названное оружие, — ему и объяснять, чего он ждёт
    const actors = byName ? named.filter(may) : all ? waiting : [waiting.find((h) => 'slot' in weapon(h)) ?? waiting.find((h) => !('none' in weapon(h))) ?? waiting[0]]
    const far: string[] = []
    for (const h of actors) {
      if (c.finished || c.turn !== 'heroes') break
      const target = foe()
      if (!target) break
      const w = weapon(h)
      if ('far' in w) far.push(h.name)
      else if ('none' in w) { if (byName || !all) lines.push(`${h.name}: такого оружия в руках нет.`) }
      else if ('why' in w) lines.push(w.why)
      else run(() => s.attack(h.uid, w.slot, target.uid))
    }
    if (far.length && !c.finished) lines.push(`На дистанции можно только стрелять или колдовать: ${far.join(', ')} ${far.length > 1 ? 'ждут' : 'ждёт'} ближнего боя.`)
  } else {
    const actors = byName ? named.filter(may) : all ? waiting : [waiting[0]]
    for (const h of actors) {
      if (c.finished || c.turn !== 'heroes') break
      run(() => (intent === 'flee' ? s.flee(h.uid) : s.skip(h.uid)))
    }
  }
  monsters()
  return lines
}
