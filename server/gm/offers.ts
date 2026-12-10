/**
 * Кнопки сценарного ведущего: что предложить игрокам по механике этапа книги (бой, удача, монеты, бутылки, вещи),
 * выходы из помещения по плану, противники сцены. Чистые функции над комнатой и деревом Книги Жизни —
 * ими пользуется сам ведущий (server/gm/script.ts) и ответы на заклинания (server/gm/spell-replies.ts).
 */
import { idx } from '@/data'
import type { BookNode, ParagraphHints } from '@/types'
import { allNodes, canFightHints, diceKey, gameLimit, gamesPlayed, hasResult, nodeFullText, nodeText, playerText, openNodes, paragraphTree, rollOf, stakeLabel } from '@/game/tree'
import type { Hero } from '@/engine/model'
import { plural } from '@/ui/format'
import { REL_GO, isYard, lookAround, secretsIn, type ExitView } from '@/engine/plans'
import type { Room, ScriptAction } from '../rooms'

export const LEAVE_OFFER: Offer = { label: '🚪 Покинуть локацию', action: { t: 'leave' } }

export interface Offer {
  label: string
  action: ScriptAction
}


/** Где в книге стоит кнопка: параграф и этап (src/game/tree.ts) */
export interface Place { loc: string; n: number; id: string }

/** Выходы оттуда, где стоит партия, — если у локации размечен план (ХАУСРУЛ: идут из помещения в соседнее).
 *  Пусто — плана нет или включён «Режим ведущего»: ходят по номерам, как раньше */
export function exitsView(room: Room): ExitView[] {
  const id = room.state.locationId
  const plan = id && !room.state.gmMode ? idx.planById.get(id) : undefined
  return plan ? lookAround(plan, room.state.room, room.state.heading, room.state.visited[plan.id] ?? [], room.state.secrets) : []
}
/** В помещении, где стоит партия, есть ненайденная потайная дверь, и стену ещё не осматривали: ведущий намекает на неё
 *  (Инструкция, стр. 15) и предлагает осмотреть стену */
export function secretHere(room: Room): boolean {
  const id = room.state.locationId
  const plan = id && !room.state.gmMode ? idx.planById.get(id) : undefined
  return !!plan && secretsIn(plan, room.state.room, room.state.secrets).length > 0 && !room.state.searched?.includes(`${id}:${room.state.room}`)
}
export const SEARCH_OFFER: Offer = { label: '🔎 Осмотреть стену', action: { t: 'search' } }
export const exitOffers = (views: ExitView[]): Offer[] => views.map((v) => ({ label: `🚪 ${REL_GO[v.rel]}: ${v.what}${v.known && !isYard(v.to) ? ` · § ${v.to}` : ''}`, action: { t: 'room', n: v.to } }))

export function treeAt(loc: string, n: number): BookNode | undefined {
  const p = idx.locationById.get(loc)?.paragraphs.find((x) => x.n === n)
  return p ? paragraphTree(p) : undefined
}

/** Игрокам текст книги показывается без номеров бутылок (src/game/tree.ts, playerText) */
export const shown = playerText

/** Текст этапа для чата: «условие — текст» (у исхода броска — выпавшие числа), без пометок ведущего */
export function nodeSay(node: BookNode): string {
  const body = nodeText(node)
  const roll = rollOf(node)
  const head = roll ? `Выпало ${roll.join(', ')}` : node.on === 'enter' ? '' : node.label
  return shown(head ? `${head}${body ? ` — ${body}` : ''}` : body)
}

export interface LuckPenalty { kind: 'death' | 'lives' | 'half'; amount?: number; text: string }

/** Последствие провала из текста: «удача — 6, иначе смерть», «Удача — 14, иначе — -2 жизни», «иначе половина жизней исчезает»,
 *  «удача — 4. Иначе — верная смерть» (через точку) */
export function luckPenalty(text: string, target: number): LuckPenalty | null {
  const m = new RegExp(`удач[аеи]\\s*[—–-]?\\s*${target}(?!\\d)[^.]{0,20}?\\.?\\s*иначе\\s*[—–-]?\\s*((?:верная\\s+)?смерть|[-−–]?\\s*(\\d+)\\s*жизн\\S*|половина жизней)`, 'i').exec(text)
  if (!m) return null
  if (/смерть/i.test(m[1])) return { kind: 'death', text: 'смерть' }
  if (/половина/i.test(m[1])) return { kind: 'half', text: 'половина жизней' }
  const amount = Number(m[2])
  return { kind: 'lives', amount, text: `−${amount} ${plural(amount, 'жизнь', 'жизни', 'жизней')}` }
}

/** Кнопки по подсказкам из текста. place — этап книги: ключи одноразовых наград, привязка боя и проверки удачи */
export const coinsWord = (n: number) => `${n} ${plural(n, 'монету', 'монеты', 'монет')}`

/** Бутылки на продажу по тексту: «бутылку (5) за 15 монет», «за каждую просит 10 монет», «по 5 монет каждую», «бутылки (4)
 *  за 5 монет и (5) за 10 монет», «2 бутылки за 20 монет: (3), (3)». Пусто — монеты и бутылки в тексте не связаны покупкой
 *  (подарок и просьба о деньгах, награда в лодке, совет за плату). */
export function bottleSales(text: string, h: ParagraphHints): { bottles: number[]; price: number; stock: number }[] {
  const prices = h.prices ?? [], bottles = h.bottles ?? []
  const t = text.toLowerCase().replace(/ё/g, 'е')
  if (!prices.length || !bottles.length || !/бутыл/.test(t)) return []
  // запас: «(4) за 5 монет (у него 4 бутылки)», «у него целых 4 таких бутылки»; иначе — сколько бутылок названо
  const stockOf = (n: number) => Number(new RegExp(`\\(${n}\\)[^()]*?\\(у него (\\d+) бутыл`).exec(t)?.[1] ?? 0) || bottles.filter((b) => b === n).length
  if (prices.length > 1) return prices.length === bottles.length ? bottles.map((n, i) => ({ bottles: [n], price: prices[i], stock: stockOf(n) })) : []
  const price = prices[0]
  const each = /за кажд/.test(t) || new RegExp(`бутыл[^.]*по ${price} монет\\S* кажд`).test(t)
  if (!each && !new RegExp(`бутыл[^.]*за ${price} монет`).test(t)) return []
  // несколько бутылок за одну цену — одна покупка
  if (!each && new RegExp(`(\\d+|две|три|четыре) бутыл\\S* за ${price} монет`).test(t)) return [{ bottles, price, stock: 1 }]
  const kinds = [...new Set(bottles)]
  const total = Number(/у него (?:целых )?(\d+) (?:таких )?бутыл/.exec(t)?.[1] ?? 0)
  return kinds.map((n) => ({ bottles: [n], price, stock: kinds.length === 1 && total ? total : stockOf(n) }))
}

export function hintOffers(h: ParagraphHints | undefined, place?: Place, text = ''): Offer[] {
  if (!h) return []
  const out: Offer[] = []
  const sales = bottleSales(text, h)
  if (sales.length) h = { ...h, prices: [], bottles: [] }
  const once = (what: string) => (place ? `${place.loc}:${place.n}:${place.id}:${what}` : undefined)
  const fightable = (h.monsters ?? []).filter((m) => !idx.monsterById.get(m)?.special)
  if (fightable.length) {
    const specs = fightable.map((m) => ({ monsterId: m, count: h.monsterCounts?.[m] ?? 1 }))
    out.push({ label: `⚔ Бой: ${specs.map((s) => `${idx.monster(s.monsterId).name}${s.count > 1 ? ` ×${s.count}` : ''}`).join(', ')}`, action: { t: 'fight', specs, ...place } })
  }
  for (const t of h.luck ?? []) out.push({ label: `🎲 Проверка удачи ${t}`, action: { t: 'luck', target: t, ...place } })
  // покупка расходует запас торговца: по ключу на каждую бутылку, из них показывается первая не купленная (fresh)
  for (const sale of sales) {
    const what = sale.bottles.length > 1 ? `${sale.bottles.length} ${plural(sale.bottles.length, 'бутылку', 'бутылки', 'бутылок')}` : 'бутылку'
    for (let k = 1; k <= sale.stock; k++) out.push({ label: `Купить ${what} за ${coinsWord(sale.price)}`, action: { t: 'buy', bottles: sale.bottles, price: sale.price, once: once(`buy:${sale.bottles.join('+')}#${k}`) } })
  }
  for (const c of h.prices ?? []) out.push({ label: `Заплатить ${coinsWord(c)}`, action: { t: 'pay', amount: c } })
  // одинаковые суммы — отдельные находки (вторая получает свой ключ: взяли одну — другая осталась)
  const seen = new Map<number, number>()
  for (const c of h.coins ?? []) {
    const k = (seen.get(c) ?? 0) + 1
    seen.set(c, k)
    out.push({ label: `Забрать ${coinsWord(c)}`, action: { t: 'coins', amount: c, once: once(k > 1 ? `coins:${c}#${k}` : `coins:${c}`) } })
  }
  // все бутылки находки — одной кнопкой и без номеров («Взять 3 бутылки»), раздать можно потом в разделе «Партия»
  const bs = h.bottles ?? []
  if (bs.length) out.push({ label: bs.length > 1 ? `Взять ${bs.length} ${plural(bs.length, 'бутылку', 'бутылки', 'бутылок')}` : 'Взять бутылку', action: { t: 'bottle', ns: bs, once: once(`bottle:${[...new Set(bs)].sort().join('+')}`) } })
  if (h.artifact) out.push({ label: 'Взять артефакт', action: { t: 'artifact', once: once('artifact') } })
  ;(h.scrolls ?? []).forEach((s, i) => out.push({ label: `Взять свиток${s.level !== undefined ? ` ${s.level} ур.` : ''}`, action: { t: 'scroll', caster: s.caster, level: s.level, once: once(`scroll:${i}`) } }))
  ;(h.items ?? []).forEach((it, i) => out.push({ label: `Взять: ${itemName(it.kind, it.id)}${(it.qty ?? 1) > 1 ? ` ×${it.qty}` : ''}`, action: { t: 'item', kind: it.kind, id: it.id, qty: it.qty, once: once(`item:${i}`) } }))
  if (h.tavern) out.push({ label: 'Отдохнуть сутки (2 монеты)', action: { t: 'rest' } })
  return out
}

export const itemName = (kind: 'weapon' | 'armor' | 'item' | 'scroll', id: string) => kind === 'scroll' ? `свиток «${idx.spellById.get(id)?.name ?? id}»` : (kind === 'weapon' ? idx.weaponById : kind === 'armor' ? idx.armorById : idx.itemById).get(id)?.name ?? id

/** Кнопки открытого этапа: механика из подсказок (бой — пока не выигран, проверка удачи — пока не пройдена), бросок
 *  по списку — пока не брошен (списки «для каждого» — сколько угодно), невыбранные варианты-дети */
export function nodeOffers(loc: string, n: number, node: BookNode, claimed: readonly string[], open: Set<string>, heroes: Hero[] = []): Offer[] {
  const P = `${loc}:${n}`
  let h = node.hints
  if (h && hasResult(P, node.id, claimed, 'won')) h = { ...h, monsters: [] }
  // ХАУСРУЛ: проверка удачи этапа — одна на партию; неудачу снимает только «Возврат времени»
  if (h && hasResult(P, node.id, claimed, 'ok', 'fail')) h = { ...h, luck: [] }
  const out = hintOffers(h, { loc, n, id: node.id }, nodeFullText(node))
  // проверку удачи заменяет (или замок открывает) предмет: кнопка, пока этап не пройден и предмет есть у живого героя
  if (node.passWith && !hasResult(P, node.id, claimed, 'ok') && heroes.some((x) => !x.status.dead && x.inventory.some((e) => e.kind === 'item' && e.ref === node.passWith))) {
    out.unshift({ label: `🗝 Открыть: ${itemName('item', node.passWith)}`, action: { t: 'pass', loc, n, id: node.id } })
  }
  if (node.action === 'final-duel' && !hasResult(P, node.id, claimed, 'won')) out.unshift({ label: '⚔ Атаковать Чёрного мага (удача 15)', action: { t: 'duel' } })
  if (node.action === 'fountain') out.push({ label: 'Выпить из фонтана', action: { t: 'fountain' } })
  const d = node.dice
  if (d && (d.repeat || !claimed.some((k) => k.startsWith(`${P}:${diceKey(node)}:roll=`)))) out.push({ label: d.repeat ? `🎲 Бросить к${d.sides} (на каждый)` : `🎲 Бросить к${d.sides} по списку`, action: { t: 'roll', loc, n, id: node.id } })
  const g = node.hints?.game
  if (g && gamesPlayed(P, node.id, claimed) < gameLimit(node)) out.push({ label: `🎲 Сыграть в кости${stakeLabel(g)}`, action: { t: 'game', loc, n, id: node.id } })
  const choices = (node.then ?? []).filter((c) => c.on === 'choice')
  if (!(node.exclusive && choices.some((c) => open.has(c.id)))) {
    for (const c of choices) if (!open.has(c.id)) out.push({ label: `▸ ${shown(c.label ?? '')}`, action: { t: 'node', loc, n, id: c.id } })
  }
  return out
}

/** Убрать уже сделанные одноразовые действия */
export function fresh(room: Room, offers: Offer[]): Offer[] {
  const taken = new Set(room.script.taken ?? [])
  const left = offers.filter((o) => !o.action.once || !taken.has(o.action.once))
  // покупки одной и той же бутылки — одна кнопка с остатком запаса
  const stock = new Map<string, number>()
  for (const o of left) if (o.action.t === 'buy') stock.set(o.label, (stock.get(o.label) ?? 0) + 1)
  const shown = new Set<string>()
  return left.flatMap((o) => {
    if (o.action.t !== 'buy') return [o]
    if (shown.has(o.label)) return []
    shown.add(o.label)
    const n = stock.get(o.label) ?? 1
    return [n > 1 ? { ...o, label: `${o.label} (в запасе ${n})` } : o]
  })
}

/** Номер помещения в реплике: «помещение 5», «№ 5», «в 5» или реплика из одного числа (а не «даю ему 5 монет») */
/** Люди по Бестиарию — на них действует «Обаяние» («трактирщиков, стражников, но не торговцев») */
export const HUMANS = new Set(['chelovek', 'strazhnik', 'rytsar', 'razboynik', 'berserker', 'amazonka', 'druid', 'belyy-mag', 'chernyy-zhrets'])

/** Противники параграфа, с которыми бой ещё не выигран: по открытым этапам (видимые) и по скрытым (засады за выбором) */
export function foesAt(loc: string, n: number, claimed: readonly string[]): { visible: { id: string; count: number; node: BookNode }[]; hidden: boolean; npcs: string[] } {
  const tree = treeAt(loc, n)
  if (!tree) return { visible: [], hidden: false, npcs: [] }
  const P = `${loc}:${n}`
  const open = openNodes(tree, P, claimed)
  const ids = new Set(open.map((x) => x.id))
  const visible = open.flatMap((node) => (hasResult(P, node.id, claimed, 'won') ? [] : (node.hints?.monsters ?? []).filter((m) => !idx.monsterById.get(m)?.special).map((id) => ({ id, count: node.hints?.monsterCounts?.[id] ?? 1, node }))))
  const hidden = allNodes(tree).some((node) => !ids.has(node.id) && canFightHints(node.hints))
  const npcs = open.flatMap((node) => [...(node.hints?.monsters ?? []).filter((m) => idx.monsterById.get(m)?.special), ...(node.npcs ?? [])])
  return { visible, hidden, npcs: [...new Set(npcs)] }
}

export const foeName = (f: { id: string; count: number }) => `${idx.monster(f.id).name}${f.count > 1 ? ` ×${f.count}` : ''}`

/** Характеристики монстра по Бестиарию («Чтение силы» вне боя) */
export function monsterStats(id: string, count: number): string {
  const m = idx.monster(id)
  const attacks = Array.isArray(m.attacks) ? `атаки ${m.attacks.join('-')}` : m.attacks === 'death' ? 'смертельная атака' : m.attacks === 'magic' ? 'бьёт только магией' : 'не атакует'
  const magic = m.spells?.length ? `магия: ${m.spells.join(', ')} (маны ${m.mana ?? 0})` : 'магией не владеет'
  return `• ${m.name}${count > 1 ? ` ×${count}` : ''}: уровень ${m.level ?? '—'}, защита ${m.defense ?? '—'}, жизни ${m.lives ?? '—'}, ${attacks}, храбрость ${m.courage ?? 'нет'}; ${magic}.`
}
