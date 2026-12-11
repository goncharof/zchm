/**
 * Дерево параграфа Книги Жизни (docs/BOOK_STRUCTURE.md, разделы 3 и 7): этапы с дословными кусками текста,
 * условием открытия и механикой. Размеченные вручную параграфы хранят дерево в данных (`tree`), остальные получают
 * его на лету из старой разметки (сцена и ветки). Что уже открыто, считается из отметок прохождения в `state.claimed`.
 */
import { idx } from '@/data'
import type { BookEffect, BookNode, NodeOn, Paragraph, ParagraphHints, ParagraphSegment } from '@/types'
import { plural } from '@/ui/format'
import { paragraphSegments, rollSides } from './book'

/** В подсказках есть монстр, с которым можно сразиться (не Мерлин, не торговец) */
export const canFightHints = (h?: ParagraphHints) => (h?.monsters ?? []).some((m) => !idx.monsterById.get(m)?.special)

const WHEN = { win: 'win', lose: 'lose', luckOk: 'ok', luckFail: 'fail' } as const

/** Ветка или сцена → этап; списки бросков — `dice` этапа и дети «i:j:rk» (как ключи наград одиночной игры) */
function fromSegment(g: ParagraphSegment, id: string, on: NodeOn): BookNode {
  const node: BookNode = { id, on, text: [] }
  if (g.label) node.label = g.label
  if (g.hints && Object.keys(g.hints).length) node.hints = g.hints
  const kids: BookNode[] = []
  g.blocks.forEach((b, j) => {
    if ('text' in b) { node.text.push({ t: b.text }); return }
    const key = `${id}:${j}`
    const options: BookNode[] = b.roll.map((o, k) => ({ id: `${key}:r${k}`, on: { roll: o.values }, text: [{ t: o.text }], ...(o.hints ? { hints: o.hints } : {}) }))
    const dice = { sides: rollSides(b.roll), key, ...(b.repeat ? { repeat: true as const } : {}) }
    // второй список в той же части — отдельный этап, открытый вместе с ней
    if (!node.dice) { node.dice = dice; kids.push(...options) }
    else kids.push({ id: key, on: 'enter', text: [], dice, then: options })
  })
  if (kids.length) node.then = kids
  return node
}

/** Дерево параграфа: ручное из данных или из сцены и веток. Исходы боя и удачи висят на корне — их откроет итог
 *  любого боя или проверки в параграфе, как раньше; без боя или проверки в параграфе такая ветка — обычный выбор */
export function paragraphTree(p: Paragraph): BookNode {
  if (p.tree) return p.tree
  const segs = paragraphSegments(p)
  const canFight = segs.some((g) => canFightHints(g.hints))
  const canLuck = segs.some((g) => (g.hints?.luck ?? []).length > 0)
  const root = fromSegment(segs.find((g) => g.kind === 'scene') ?? { kind: 'scene', blocks: [] }, p.segments ? '0' : 'p', 'enter')
  const kids: BookNode[] = []
  segs.forEach((g, i) => {
    if (g.kind === 'scene') return
    // условие без текста («Если у вас нет ключа, то уходите») — пояснение, видно сразу
    if (!g.blocks.length) { kids.push({ id: String(i), on: 'enter', text: [{ t: `${g.label}.` }] }); return }
    const later = g.when && (g.when === 'win' || g.when === 'lose' ? canFight : canLuck)
    kids.push(fromSegment(g, String(i), later ? WHEN[g.when!] : 'choice'))
  })
  if (kids.length) root.then = [...(root.then ?? []), ...kids]
  return root
}

/** Отметки итога: этап `id` → `место:id:won` и т. д. */
const RESULT = { win: 'won', lose: 'lost', flee: 'fled', ok: 'ok', fail: 'fail' } as const
export type BookResult = (typeof RESULT)[keyof typeof RESULT]

/** Все этапы дерева по порядку (полный текст, проверки данных) */
export function allNodes(root: BookNode): BookNode[] {
  return [root, ...(root.then ?? []).flatMap(allNodes)]
}

export function findNode(root: BookNode, id: string): BookNode | undefined {
  return allNodes(root).find((n) => n.id === id)
}

/** Родитель этапа (у корня — нет) */
export function parentOf(root: BookNode, id: string): BookNode | undefined {
  return allNodes(root).find((n) => (n.then ?? []).some((c) => c.id === id))
}

/** Выпавшие числа, при которых открывается исход броска (у других этапов — null) */
export const rollOf = (n: BookNode): number[] | null => (typeof n.on === 'object' && 'roll' in n.on ? n.on.roll : null)

/** Ключ отметки броска списка этапа */
export const diceKey = (n: BookNode) => n.dice?.key ?? n.id

/**
 * Открытые этапы параграфа по порядку чтения. place — «локация:номер», claimed — отметки прохождения:
 * `место:id:open` (выбран вариант), `место:id:won|lost|fled|ok|fail` (итог боя или проверки этапа),
 * `место:ключ:roll=r` (бросок по списку). Исход боя или удачи открывается, если такой итог отмечен у родителя или у
 * этапа в его поддереве, у которого своих исходов этого вида нет (старая разметка вешает исходы на корень).
 */
export function openNodes(root: BookNode, place: string, claimed: readonly string[] = []): BookNode[] {
  const set = new Set(claimed)
  const marked = (id: string, what: string) => set.has(`${place}:${id}:${what}`)
  const rolled = (key: string) => claimed.filter((k) => k.startsWith(`${place}:${key}:roll=`)).map((k) => Number(k.slice(k.indexOf('=') + 1)))
  const resultIn = (parent: BookNode, on: keyof typeof RESULT): boolean => {
    const what = RESULT[on]
    const own = (n: BookNode) => (n.then ?? []).some((c) => c.on === on)
    return allNodes(parent).some((n) => marked(n.id, what) && (n === parent || !own(n)))
  }
  const opens = (parent: BookNode, c: BookNode): boolean => {
    const on = c.on
    if (on === 'enter') return true
    if (on === 'choice') return marked(c.id, 'open')
    if (typeof on === 'object' && 'mark' in on) return on.mark.some((m) => set.has(m))
    if (typeof on === 'object') return !!parent.dice && !parent.dice.repeat && rolled(diceKey(parent)).some((r) => on.roll.includes(r))
    return resultIn(parent, on)
  }
  const out: BookNode[] = []
  const visit = (n: BookNode) => {
    out.push(n)
    for (const c of n.then ?? []) if (opens(n, c)) visit(c)
  }
  visit(root)
  return out
}

/** Этапы, которые открылись после новой отметки (по порядку чтения) */
export function revealedBy(root: BookNode, place: string, claimed: readonly string[], mark: string): BookNode[] {
  const before = new Set(openNodes(root, place, claimed.filter((k) => k !== mark)).map((n) => n.id))
  return openNodes(root, place, claimed.includes(mark) ? claimed : [...claimed, mark]).filter((n) => !before.has(n.id))
}

/** У exclusive-этапа выбор один: варианты закрыты, как только выбран один из них — или открыт соседний этап по отметке
 *  другого помещения («если с вами рыцарь смерти» — он сам открывает сундук, и загадку уже не отгадывают) */
export function choicesClosed(n: BookNode, open: ReadonlySet<string>): boolean {
  return !!n.exclusive && (n.then ?? []).some((c) => (c.on === 'choice' || (typeof c.on === 'object' && 'mark' in c.on)) && open.has(c.id))
}

/** Варианты выбора, которые сейчас можно сделать: дети открытых этапов с on: choice, ещё не выбранные
 *  (у exclusive-этапа — пока не выбран ни один, choicesClosed) */
export function openChoices(root: BookNode, place: string, claimed: readonly string[] = []): BookNode[] {
  const open = openNodes(root, place, claimed)
  const ids = new Set(open.map((n) => n.id))
  return open.flatMap((n) => {
    if (choicesClosed(n, ids)) return []
    return (n.then ?? []).filter((c) => c.on === 'choice' && !ids.has(c.id))
  })
}

/** Этапы, противник которых не пускает партию из помещения вглубь, пока бой с ним не выигран: открытые этапы, где
 *  монстры нападают сами (hints.attack), и этапы с пометкой `bars: true` — те стоят на пути и до выбора; `bars: false`
 *  снимает запрет с напавшего, мимо которого книга велит бежать. ХАУСРУЛ (docs/RULES.md): бегство и поражение не
 *  открывают дороги — «убежать от противника» значит отступить */
export function guards(root: BookNode, place: string, claimed: readonly string[] = []): BookNode[] {
  const open = new Set(openNodes(root, place, claimed).map((n) => n.id))
  return allNodes(root).filter((n) => canFightHints(n.hints) && !hasResult(place, n.id, claimed, 'won') && (n.bars ?? (!!n.hints?.attack && open.has(n.id))))
}

/** Что в открытом параграфе обязательно, но ещё не разыграно, — встреча в пути не отпускает партию, пока это есть:
 *  `fight` — монстры нападают сами, а боя ещё не было; `dice` — не брошен кубик по списку исходов; `effects` — не
 *  приняты последствия открытого этапа; `luck` — не пройдена проверка удачи, неудача в которой чем-то грозит (у этапа
 *  есть исход «неудача»). Выбор вариантов и добровольное («поймать единорога — удача 12») обязательным не считается. */
export type Unresolved = 'fight' | 'dice' | 'effects' | 'luck'
export function unresolved(root: BookNode, place: string, claimed: readonly string[] = []): Unresolved | null {
  for (const n of openNodes(root, place, claimed)) {
    const has = (...what: BookResult[]) => what.some((w) => hasResult(place, n.id, claimed, w))
    if (n.hints?.attack && canFightHints(n.hints) && !has('won', 'fled', 'lost')) return 'fight'
    if (n.dice && !n.dice.repeat && !claimed.some((k) => k.startsWith(`${place}:${diceKey(n)}:roll=`))) return 'dice'
    if (n.effects?.length && !claimed.includes(`${place}:${n.id}:fx`)) return 'effects'
    if (n.hints?.luck?.length && !has('ok', 'fail') && (n.then ?? []).some((c) => c.on === 'fail')) return 'luck'
  }
  return null
}

/** Текст этапа для игроков: без пометок ведущего. Если пометку вырезали из середины («…сидит раненый берсеркер
 *  (у берсеркера 5 жизней). Кровь течет…»), а следующий кусок начинается с заглавной — между ними ставится точка */
export function nodeText(n: BookNode): string {
  const parts = n.text.filter((x) => !x.gm).map((x) => x.t.trim()).filter(Boolean)
  return parts.map((t, i) => (i < parts.length - 1 && !/[.!?…:;,—–»”"-]$/.test(t) && /^[А-ЯЁA-Z]/.test(parts[i + 1]) ? `${t}.` : t)).join(' ')
}

/** Текст книги для игрока. Номер бутылки «(5)» — пометка ведущего: по Инструкции (стр. 16) герои не знают, что в
 *  бутылке, и узнают это заклинанием «Идентификация предметов», распознавателем (только «опасна или нет») или выпив.
 *  Игрокам текст показывается без номера — у сценарного ведущего, в одиночной игре и в комнате без ведущего: «дарит
 *  вам (6)» → «дарит вам (бутылка)», «в ларце (6), (6)» → «в ларце (2 бутылки)», а где книга назвала бутылку словом,
 *  пометка снимается («бутылку (5) за 15 монет» → «бутылку за 15 монет»). Слова книги не меняются. Ведущий (режим
 *  ведущего, хозяин комнаты с живым ведущим) видит книгу как есть. */
export function playerText(t: string): string {
  return t.replace(BOTTLE_MARKS, (_all, lead: string, wrapped: string | undefined, bare: string | undefined, at: number, whole: string) => {
    const count = (wrapped ?? bare ?? '').match(/\([1-6]\)/g)?.length ?? 1
    // книга сама назвала бутылку словом («предлагает бутылку (5) за 15 монет», «на столе 2 бутылки (5), (5)») — пометка
    // просто снимается; слово считается её хозяином, если стоит раньше в той же фразе и после него нет запятой
    const before = whole.slice(0, at)
    const phrase = before.slice(Math.max(...['.', '!', '?', '…'].map((c) => before.lastIndexOf(c))) + 1)
    const word = /(бутыл[а-яё]*)[^,]*$/i.exec(phrase)?.[1]
    // «предлагает бутылку за 5 монет: (6), (2), (4)» — слово в единственном числе, а бутылок несколько: число остаётся
    if (word && (count === 1 || !/[ауе]$/i.test(word))) return ''
    return `${lead}(${count > 1 ? `${count} ${plural(count, 'бутылка', 'бутылки', 'бутылок')}` : 'бутылка'})`
  })
}
/** Пометки бутылок подряд — «(5)», «(5), (4)», «(2) и (3)», в том числе в общих скобках «((2), (2))», — вместе с
 *  пробелом и двоеточием перед ними */
const BOTTLE_MARKS = (() => {
  const one = String.raw`\([1-6]\)`
  const run = String.raw`${one}(?:\s*(?:,|и)?\s*${one})*`
  return new RegExp(String.raw`(\s*:?\s*)(?:\(\s*(${run})\s*\)|(${run}))`, 'g')
})()

/** Полный текст этапа (вместе с пометками ведущего) */
export function nodeFullText(n: BookNode): string {
  return n.text.map((x) => x.t).join(' ')
}

/** Итог проверки этапа уже отмечен */
export function hasResult(place: string, id: string, claimed: readonly string[], ...what: BookResult[]): boolean {
  return what.some((w) => claimed.includes(`${place}:${id}:${w}`))
}

/** Последствие словами для кнопки и журнала: «−2 жизни каждому», «спутник: дварф на 3 боя» */
export function effectLabel(e: BookEffect): string {
  const each = 'who' in e && e.who === 'each' ? ' каждому' : ''
  if ('lives' in e) {
    const v = e.lives
    if (v === 'death') return `смерть${each}`
    if (v === 'half') return `половина жизней${each}`
    if (v === 'full') return `все жизни восстановлены${each}`
    if (typeof v === 'object') return 'heal' in v ? `+1к${v.heal} жизней${each}` : 'set' in v ? `жизней остаётся ${v.set}${each}` : `−1к${v.dice} жизней${each}`
    return `${v < 0 ? '−' : '+'}${Math.abs(v)} ${plural(Math.abs(v), 'жизнь', 'жизни', 'жизней')}${each}`
  }
  if ('xp' in e) return `+${e.xp} опыта${each}`
  if ('strip' in e) return `пропадают все вещи, кроме денег и артефактов${each}`
  if ('coins' in e) {
    const v = e.coins
    if (v === 'half') return `половина денег${each}`
    if (v === 'third') return `треть денег${each}`
    if (v === 'all') return `все деньги${each}`
    return `${v < 0 ? '−' : '+'}${Math.abs(v)} ${plural(Math.abs(v), 'монета', 'монеты', 'монет')}${each}`
  }
  if ('weapon' in e) return e.weapon === 'held' ? `оружие в руках ломается${each}` : e.weapon === 'best' ? 'пропадает лучшее оружие (кроме волшебного)' : 'минус одно оружие (не волшебное)'
  if ('armor' in e) return `пропадают доспехи${each}`
  if ('leave' in e) {
    const to = e.to ? idx.locationById.get(e.to)?.name : undefined
    return `${e.ruin ? 'этого места больше нет, ' : ''}партия оказывается ${to ? `у локации «${to}»` : 'снаружи'}`
  }
  // слежка — тайна: ни кнопка, ни журнал о ней не говорят
  if ('stalker' in e) return ''
  const m = idx.monsterById.get(e.companion)
  return `спутник: ${m?.name ?? e.companion} на ${e.battles ?? 3} ${plural(e.battles ?? 3, 'бой', 'боя', 'боёв')}`
}
/** Последствия этапа одной строкой для кнопки и рассказа; тайные (слежка) в неё не попадают */
export const effectsLabel = (list: readonly BookEffect[] = []): string => list.map(effectLabel).filter(Boolean).join(', ')

/** Сколько раз соперник этапа играет в кости: столько, сколько сказано в разметке; иначе один раз, если итог открывает
 *  исходы ok/fail, и сколько угодно, если ставка применяется сразу (ХАУСРУЛ, GameSession.diceGame) */
export function gameLimit(n: BookNode): number {
  const g = n.hints?.game
  if (!g) return 0
  return g.times ?? (gameHasOutcomes(n) ? 1 : Infinity)
}

/** Итог игры в кости открывает исходы этапа (ok — выигрыш, fail — проигрыш), а не применяет ставку сам */
export const gameHasOutcomes = (n: BookNode) => (n.then ?? []).some((c) => c.on === 'ok' || c.on === 'fail')

/** Сколько игр в кости на этапе уже сыграно (отметки `место:game#k`) */
export function gamesPlayed(place: string, id: string, claimed: readonly string[]): number {
  return claimed.filter((k) => k.startsWith(`${place}:${id}:game#`)).length
}

/** Ставка словами для кнопки: «на 10 монет», «на 3 жизни» */
export function stakeLabel(g: NonNullable<ParagraphHints['game']>): string {
  if (!g.stake) return ''
  return g.of === 'lives' ? ` на ${g.stake} ${plural(g.stake, 'жизнь', 'жизни', 'жизней')}` : ` на ${g.stake} ${plural(g.stake, 'монету', 'монеты', 'монет')}`
}

/** Тяжёлое последствие (смерть, половина жизней, «у вас 1 жизнь», потеря вещей) — его принимают кнопкой, а не применяют сами */
export const deadlyEffect = (e: BookEffect) => ('lives' in e && (e.lives === 'death' || e.lives === 'half' || (typeof e.lives === 'object' && 'set' in e.lives))) || 'strip' in e
