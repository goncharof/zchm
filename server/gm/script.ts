/**
 * Сценарный ведущий без ИИ: ведёт игру по дереву этапов Книги Жизни (src/game/tree.ts).
 * Показывает открытые этапы параграфа и их кнопки; выбранный вариант выполняет движком, исходы боя и проверок открывает сам.
 * Работает как самостоятельный режим и как запасной ведущий, когда модели ИИ недоступны.
 */
import { randomUUID } from 'node:crypto'
import { idx } from '@/data'
import type { BookNode } from '@/types'
import { allNodes, canFightHints, deadlyEffect, diceKey, effectsLabel, findNode, gameLimit, gamesPlayed, hasResult, nodeFullText, nodeText, openChoices, openNodes, paragraphTree, parentOf, revealedBy, rollOf, stakeLabel, unresolved } from '@/game/tree'
import type { Hero } from '@/engine/model'
import { isConscious } from '@/engine/character'
import { GameError } from '@/game/session'
import { plural } from '@/ui/format'
import { reminders } from '@/game/referee'
import { SECRET_HINT, describeExits, isYard, roomOf, type ExitView } from '@/engine/plans'
import { SERVICES, knownNodes, shortestRoute } from '@/engine/world'
import { DEAD_AT } from '@/engine/rules'
import type { ChatChoice, ChatMessage } from '@/net/protocol'
import type { Room, ScriptAction } from '../rooms'
import type { GmContext, GmEvent } from './types'
import type { NarrateRequest, Narrator } from './narrator'
import { combatEndEvent, travelEvent } from './events'
import { fightByWords, fightClauses, fightIntent, fightStatus, fightTail, finishedLine, finishWords } from './fight'
import { bestiaryLine, enterFlavor, fightFlavor } from './flavor'
import { ENTER, HEAL, HELLO, HELP, HELP_TEXT, LEAVE, LOOK, LOOK_QUESTION, ONWARD, REST, REST_TERMS, RETREAT, ROUTES, SEARCH, SHOP, SMALLTALK, TRAVEL, WAIT, YESNO, cellsWord, mapReply, placesMentioned, placesNamed, sameStem, servicesReply, stateAnswer, stems, vitalsReply, type PlaceMatch, type SceneView } from './talk'
import { clauses, GENERIC, intentKinds, matchChoice, QUESTION, QUESTION_WORDS, ranges, roomNumber, TAKE, WAY_WORDS, wayTarget, WHERE } from './match'
import { coinsWord, exitOffers, exitsView, foesAt, fresh, itemName, LEAVE_OFFER, luckPenalty, nodeOffers, nodeSay, SEARCH_OFFER, secretHere, shown, treeAt, type Offer } from './offers'
import { senseReply, spellReply } from './spell-replies'

export { stems } from './talk'
export { bottleSales, luckPenalty, type LuckPenalty } from './offers'
export { clauses, matchChoice, ranges, roomNumber } from './match'

export const SCRIPT_AUTHOR = 'Ведущий · сценарий'

/** Как ходить в бою — при его начале и когда реплика в бою не про бой */
const FIGHT_HINT = 'Ходы — словами («стреляю в гнолла», «сходимся вплотную», «бью», «колдую магическую стрелу», «лечу Конана», «бежим») или на экране «Бой».'

/** Через сколько тишины в чате ведущий встречает вернувшихся напоминанием, на чём остановились */
export const RECAP_AFTER_MS = 3 * 3_600_000

export class ScriptedGm {
  constructor(private ctx: GmContext, private narrator?: Narrator) {}

  /** Рассказчик включён: режим «сценарный», хозяин не выключил, есть модель */
  private narratorOn(room: Room): boolean {
    return room.gm === 'script' && room.narrator && !!this.narrator?.available()
  }

  /** Дописать к сообщению фразу-другую от модели; не ответила или занята — запасную строку из FLAVOR */
  private narrateInto(room: Room, msg: ChatMessage, req: NarrateRequest, fallback: string): void {
    const append = (text: string) => {
      if (!text || !room.chatById(msg.id)) return
      msg.text = `${msg.text}\n\n${text}`
      this.ctx.updateChat(room, msg)
      this.ctx.persist(room)
    }
    if (!this.narratorOn(room) || room.narrating) { append(fallback); return }
    room.narrating = true
    void this.narrator!.narrate({ ...req, previous: room.lastNarration || undefined }).then((text) => { if (text) room.lastNarration = text; append(text ?? fallback) }, () => append(fallback)).finally(() => { room.narrating = false })
  }

  /** Отправить сообщение ведущего с кнопками */
  private say(room: Room, text: string, offers: Offer[] = []): ChatMessage {
    const id = randomUUID()
    const choices: ChatChoice[] = offers.map((o) => {
      const cid = randomUUID().slice(0, 12)
      room.choiceActions[cid] = { messageId: id, action: o.action }
      return { id: cid, label: o.label }
    })
    return this.ctx.chat(room, { id, from: 'gm', author: SCRIPT_AUTHOR, text, ...(choices.length ? { choices, used: [] } : {}) })
  }

  /** Герой, который действует за игрока: его первый герой в сознании, иначе его первый живой, иначе первый в сознании
   *  или живой в партии (герой без сознания не сразится с Чёрным магом и не возьмёт находку) */
  private actor(room: Room, playerId?: string): Hero | undefined {
    const alive = room.state.heroes.filter((h) => !h.status.dead)
    const own = playerId ? room.players.get(playerId)?.heroUids ?? [] : []
    const mine = (h: Hero) => own.includes(h.uid)
    const awake = (h: Hero) => !h.status.unconscious
    return alive.find((h) => mine(h) && awake(h)) ?? alive.find(mine) ?? alive.find(awake) ?? alive[0]
  }

  /** Игрок ведёт партию в помещение n своей локации (номером, словами или кнопкой на экране локации). Один за столом —
   *  идём сразу; несколько игроков — это предложение команде: голос за кнопку этого выхода (если её ещё нет — ведущий
   *  её покажет), дальше решает отсчёт (server/votes.ts). Пути нет — отказ без голосования. agreed — команда уже
   *  согласовала ход (режим «когда все готовы»: реплики отданы ведущему, когда готовы все). */
  goRoom(room: Room, n: number, playerId?: string, agreed = false): void {
    const locId = room.state.locationId
    if (!locId) { this.say(room, 'Партия не в локации: войдите в неё с карты.'); return }
    if (agreed || !playerId || !this.ctx.voting(room) || n === room.state.room || room.session().roomBlocked(n)) { this.presentParagraph(room, locId, n, playerId); return }
    // кнопка этого выхода среди последних сообщений ведущего
    let target: { messageId: string; choiceId: string } | undefined
    for (const m of room.chat.slice(-12).reverse()) {
      const c = m.choices?.find((x) => !m.used?.includes(x.id) && room.choiceActions[x.id]?.action.t === 'room' && (room.choiceActions[x.id].action as { n: number }).n === n)
      if (c) { target = { messageId: m.id, choiceId: c.id }; break }
    }
    if (!target) {
      const who = room.players.get(playerId)?.name ?? 'Игрок'
      const where = n > 0 ? `в помещение ${n}` : 'туда, где партия уже была'
      const msg = this.say(room, `${who} предлагает идти ${where}.`, [{ label: n > 0 ? `🚪 В помещение ${n}` : '🚪 Идти', action: { t: 'room', n } }])
      target = { messageId: msg.id, choiceId: msg.choices![0].id }
    }
    this.ctx.vote(room, playerId, target.messageId, target.choiceId)
  }

  /** Пойти выходом, названным словами: один подходит — идём, несколько — уточнить, ни одного — сказать, что там глухо */
  private takeWay(room: Room, found: ExitView[], playerId?: string, agreed = false): void {
    if (found.length === 1 && room.state.locationId) { this.goRoom(room, found[0].to, playerId, agreed); return }
    const views = found.length ? found : exitsView(room)
    // прохода нет — может быть, партия хочет наружу: кнопка «покинуть» рядом с выходами
    this.say(room, `${found.length ? 'Уточните, куда именно.' : 'В ту сторону прохода нет.'} ${describeExits(views)}`, [...exitOffers(views), ...(found.length ? [] : [LEAVE_OFFER])])
  }

  /** Открыть параграф: открытые этапы (при первом входе — сцена) и их кнопки */
  presentParagraph(room: Room, locId: string, n: number, playerId?: string): void {
    const loc = idx.locationById.get(locId)
    // двор, перекрёсток — место плана без параграфа: партия проходит через него, читать там нечего
    const yard = loc && isYard(n) && room.state.locationId === loc.id ? roomOf(idx.planById.get(loc.id) ?? { id: '', entrances: [], rooms: [] }, n) : undefined
    if (loc && yard) {
      const s = room.session()
      const fighting = !!room.state.combat && !room.state.combat.finished
      const why = n !== room.state.room && fighting ? 'Сначала закончите бой.' : s.roomBlocked(n)
      if (!why) s.placeIn(n)
      room.script = { ...room.script, locationId: loc.id, n: why ? room.script.n : null }
      const views = exitsView(room)
      const msg = this.say(room, `${why ?? `${yard.kind[0].toUpperCase()}${yard.kind.slice(1)}.`} ${describeExits(views)}`, exitOffers(views))
      if (!why) { room.script = { ...room.script, scene: msg.id }; this.ctx.stateChanged(room) }
      return
    }
    const p = loc?.paragraphs.find((x) => x.n === n)
    if (!loc || !p) { this.say(room, `В «${loc?.name ?? locId}» нет помещения ${n}. Назовите номер с плана.`); return }
    const s = room.session()
    const inside = loc.id !== 'doroga' && room.state.locationId === loc.id
    if (inside) {
      // по плану идут из помещения в соседнее или возвращаются в пройденное; во время боя с места не уходят
      const fighting = !!room.state.combat && !room.state.combat.finished
      const why = n !== room.state.room && fighting && idx.planById.has(loc.id) && !room.state.gmMode ? 'Сначала закончите бой.' : s.roomBlocked(n)
      if (why) {
        const views = exitsView(room)
        this.say(room, `${why} ${describeExits(views)}`, exitOffers(views))
        return
      }
    }
    const before = (room.state.visited[loc.id] ?? []).includes(n)
    if (inside) s.placeIn(n)
    else s.markVisited(loc.id, n)
    if (loc.id === 'doroga') s.dismissRoad(n)
    room.script = { ...room.script, locationId: loc.id, n }
    const head = loc.id === 'doroga' ? `В пути (§ ${n}).` : `${loc.name}, помещение ${n}${before ? ' (вы здесь уже были)' : ''}.`
    const nodes = openNodes(paragraphTree(p), `${loc.id}:${n}`, room.state.claimed)
    const msg = this.sayNodes(room, loc.id, n, [head], nodes, [], playerId, !before)
    // связка-атмосфера при первом входе: от рассказчика (модель), иначе запасная строка — не текст книги
    // переход книги («летит в центр города») уже открыл другое помещение — сцена там
    if (room.script.locationId === loc.id && room.script.n === n) room.script = { ...room.script, scene: msg.id }
    if (!before) {
      const kind = loc.id === 'doroga' ? undefined : roomOf(idx.planById.get(loc.id) ?? { id: '', entrances: [], rooms: [] }, n)?.kind
      this.narrateInto(room, msg, { place: loc.id === 'doroga' ? `в пути, встреча § ${n}` : `${loc.name}, помещение ${n}`, event: 'enter', scene: nodes.map(nodeSay).join(' ') }, this.mood(room, enterFlavor(loc.id, kind, n + room.state.day, room.script.lastFlavor)))
    }
    this.ctx.stateChanged(room)
  }

  /** Рассказать открывшиеся этапы с их кнопками. Последствия этапов применяются сами (один раз, отметка в сессии);
   *  смерть и потеря половины жизней — кнопкой. jump — этапы открылись только что: переход в другое помещение выполняется */
  private sayNodes(room: Room, loc: string, n: number, head: string[], nodes: BookNode[], extra: Offer[] = [], playerId?: string, jump = true, done: Record<string, string[]> = {}): ChatMessage {
    const s = room.session()
    const P = `${loc}:${n}`
    const actor = this.actor(room, playerId)
    const offers = [...extra]
    const text = nodes.map((x) => {
      const parts = [nodeSay(x)]
      // намёк, пока бой этапа не выигран: «Похоже, он что-то охраняет»
      if (x.teaser && !hasResult(P, x.id, room.state.claimed ?? [], 'won')) parts.push(x.teaser)
      // тайное последствие (слежка) применяется молча: подписи у него нет
      const byBook = (label: string, lines: string[]) => (label ? `По книге: ${label}. ${lines.join(' ')}`.trim() : lines.join(' '))
      if (done[x.id]) parts.push(byBook(effectsLabel(x.effects), done[x.id]))
      else if (x.effects?.length && !(room.state.claimed ?? []).includes(`${P}:${x.id}:fx`)) {
        const label = effectsLabel(x.effects)
        if (x.effects.some(deadlyEffect)) offers.unshift({ label: `Принять последствия: ${label}`, action: { t: 'effects', loc, n, id: x.id, heroUid: actor?.uid } })
        else {
          try { parts.push(byBook(label, s.bookEffects(`${P}:${x.id}`, actor?.uid))) }
          catch (e) { parts.push(byBook(label, [(e as Error).message])) }
        }
      }
      return parts.filter(Boolean).join('\n\n')
    })
    const claimed = room.state.claimed ?? []
    const tree = treeAt(loc, n)
    const open = new Set(tree ? openNodes(tree, P, claimed).map((x) => x.id) : [])
    // по книге монстры нападают сами: бой начнётся без кнопки (если другой бой не идёт)
    const ambush = this.ambushIn(room, P, nodes)
    const fighting = this.fighting(room)
    const fromNodes = fresh(room, nodes.flatMap((x) => nodeOffers(loc, n, x, claimed, open, room.state.heroes))).filter((o) => !(ambush && o.action.t === 'fight' && o.action.id === ambush.id) && !(fighting && o.action.t === 'fight'))
    // куда дальше: по размеченному плану — выходы из помещения, иначе общая кнопка
    const views = loc !== 'doroga' && room.state.locationId === loc ? exitsView(room) : []
    // потайная дверь: намёк — при входе в помещение, кнопка — пока стену не осмотрели
    const secret = loc !== 'doroga' && room.state.locationId === loc && room.state.room === n && secretHere(room)
    offers.push(...fromNodes, ...(secret ? [SEARCH_OFFER] : []), ...(views.length ? exitOffers(views) : [{ label: 'Идти дальше', action: { t: 'next' } as ScriptAction }]))
    // при входе в помещение (есть заголовок) выходы названы и словами: «Впереди площадь, направо дверь…»
    const msg = this.say(room, [...head, ...text, head.length && secret ? SECRET_HINT : '', head.length && views.length ? describeExits(views) : ''].filter(Boolean).join('\n\n'), offers)
    if (ambush) this.startAmbush(room, loc, n, ambush, playerId)
    // «летит в центр города (локация 41)» — партия переходит в названное помещение
    const to = jump ? nodes.find((x) => x.goto !== undefined)?.goto : undefined
    if (to !== undefined && to !== n) this.presentParagraph(room, loc, to, playerId)
    return msg
  }

  /** Этап среди показанных, где монстры нападают сами (hints.attack) и бой ещё не выигран; пока идёт другой бой — нет */
  private ambushIn(room: Room, P: string, nodes: BookNode[]): BookNode | undefined {
    if (room.state.combat && !room.state.combat.finished) return undefined
    return nodes.find((x) => x.hints?.attack && canFightHints(x.hints) && !hasResult(P, x.id, room.state.claimed ?? [], 'won'))
  }

  /** Начать бой нападающего этапа сам, как сделал бы живой ведущий */
  private startAmbush(room: Room, loc: string, n: number, node: BookNode, playerId?: string): void {
    const h = node.hints!
    const specs = (h.monsters ?? []).filter((m) => !idx.monsterById.get(m)?.special).map((monsterId) => ({ monsterId, count: h.monsterCounts?.[monsterId] ?? 1 }))
    try { this.apply(room, playerId ?? '', { t: 'fight', specs, loc, n, id: node.id, ambush: true }) } catch (e) {
      if (!(e instanceof GameError) && !(e instanceof Error && e.name === 'GameError')) throw e
      this.say(room, (e as Error).message)
    }
  }

  /** События игры и реплики игроков */
  handle(room: Room, events: GmEvent[], texts: { author: string; text: string; playerId?: string }[]): void {
    for (const ev of events) {
      if (ev.type === 'travel') this.onTravel(room, ev)
      else if (ev.type === 'enter') this.onEnter(room)
      else if (ev.type === 'combatEnd') this.onCombatEnd(room, ev)
      else if (ev.type === 'spell' && ev.spell) {
        const r = spellReply(room, ev.spell)
        this.say(room, r.text, r.offers ?? [])
      } else if (ev.type === 'pass') {
        this.say(room, room.state.locationId ? 'Все готовы. Выберите вариант выше или назовите номер помещения на плане.' : 'Все готовы. Выберите путь на карте или войдите в локацию.')
      } else {
        this.say(room, ev.text)
      }
    }
    const unmatched: { author: string; text: string }[] = []
    this.fightSaid = false
    for (const t of texts) this.handleText(room, t, unmatched)
    if (unmatched.length) this.tableDecision(room, unmatched)
    this.remind(room)
    // этапы, открытые событием (исход боя), могли изменить состояние: последствия, спутник
    this.ctx.stateChanged(room)
  }

  /** Бой закрыт: его исход открывает этапы книги */
  private onCombatEnd(room: Room, ev: GmEvent): void {
    // бой начат не кнопкой ведущего (экран боя) — итог относится к параграфу, где стоит партия, и открывает исходы корня
    const here = room.script.locationId && room.script.n != null ? { loc: room.script.locationId, n: room.script.n } : undefined
    const f: { loc: string; n: number; id?: string } | undefined = room.script.fight ?? here
    delete room.script.fight
    const tree = f ? treeAt(f.loc, f.n) : undefined
    const what = ev.outcome === 'victory' ? 'won' : ev.outcome === 'fled' ? 'fled' : 'lost'
    let shownNodes: BookNode[] = []
    if (f && tree && ev.outcome) {
      const at = `${f.loc}:${f.n}:${f.id ?? tree.id}`
      // итог боя с кнопки этапа отметила сессия (endCombat); бой с экрана боя отмечается здесь
      if (f.id === undefined) room.session().bookMark(at, what)
      shownNodes = revealedBy(tree, `${f.loc}:${f.n}`, room.state.claimed ?? [], `${at}:${what}`)
    }
    const mood = ev.outcome ? this.mood(room, fightFlavor(ev.outcome, room.state.day + (f?.n ?? 0), room.script.lastFlavor)) : ''
    const msg = f && shownNodes.length ? this.sayNodes(room, f.loc, f.n, [ev.text], shownNodes) : this.say(room, `${ev.text} Продолжайте: выберите вариант выше или назовите номер следующего помещения.`)
    if (ev.outcome) {
      const locName = f ? idx.locationById.get(f.loc)?.name ?? f.loc : ''
      this.narrateInto(room, msg, { place: f ? `${locName}, помещение ${f.n}` : 'место боя', event: ev.outcome, scene: shownNodes.map(nodeSay).join(' ') || ev.text }, mood)
    }
  }

  /** Оконченный бой закрывают словами («завершаем бой», «идём дальше»): трофеи забирает герой говорящего, дальше — как
   *  после кнопки «Завершить бой» на экране боя */
  private finishFight(room: Room, playerId?: string): void {
    const s = room.session()
    const c = room.state.combat!
    const taker = this.actor(room, playerId)
    try {
      if (c.finished === 'victory' && taker) for (const it of [...(c.loot ?? [])]) s.takeLoot(taker.uid, it.uid)
      s.endCombat()
    } catch (e) {
      if (!(e instanceof GameError) && !(e instanceof Error && e.name === 'GameError')) throw e
      this.say(room, (e as Error).message)
      return
    }
    this.onCombatEnd(room, combatEndEvent(room.state))
    this.ctx.stateChanged(room)
  }

  /** Партия прошла по карте: где она теперь; встречи из главы «Дорога» ведущий открывает сам */
  private onTravel(room: Room, ev: GmEvent): void {
    const enc = ev.encounters ?? []
    // встреча может повториться в другом походе — взятое на ней в прошлый раз снова доступно
    if (enc.length) room.script.taken = (room.script.taken ?? []).filter((k) => !enc.some((n) => k.startsWith(`doroga:${n}:`)))
    // партия ушла с места прошлой сцены: «осмотреться» её больше не повторяет
    room.script = { ...room.script, locationId: null, n: null, scene: undefined }
    const here = room.world?.nodes.find((x) => x.id === room.state.worldNodeId)
    // локации может уже не быть (затоплена, рухнула — последствие книги): войти в неё не предлагаем
    const open = !!here?.locationId && !room.state.ruined?.includes(here.locationId)
    const offers: Offer[] = !enc.length && open ? [{ label: `🚪 Войти: ${here!.name}`, action: { t: 'enter' } }] : []
    this.say(room, `${ev.text}${enc.length ? '' : open ? ' Куда дальше? Войдите в локацию или выберите путь на карте.' : ' Куда дальше? Выберите путь на карте.'}`, offers)
    for (const n of enc) this.presentParagraph(room, 'doroga', n)
  }

  /** Партия вошла в локацию: что видно от входа */
  private onEnter(room: Room): void {
    const loc = room.state.locationId ? idx.locationById.get(room.state.locationId) : null
    room.script = { ...room.script, locationId: loc?.id ?? null, n: null }
    const views = exitsView(room)
    const msg = views.length ? this.say(room, `Вы входите: «${loc?.name ?? ''}». ${describeExits(views)}`, exitOffers(views)) : this.say(room, `Вы входите: «${loc?.name ?? ''}». Назовите номер помещения или нажмите его на плане.`)
    room.script = { ...room.script, scene: msg.id }
  }

  private fighting(room: Room): boolean {
    return !!room.state.combat && !room.state.combat.finished
  }

  /** Параграф, в котором стоит партия: помещение своей локации или встреча в пути. Партия ушла (кнопкой на экране) — нет */
  private here(room: Room): { loc: string; n: number } | null {
    const { locationId: loc, n } = room.script
    if (!loc || n == null) return null
    return loc === 'doroga' ? (room.state.locationId ? null : { loc, n }) : room.state.locationId === loc ? { loc, n } : null
  }

  /** Встреча в пути не отпускает партию, пока в ней есть обязательное: нападение, бросок по списку, последствия,
   *  опасная проверка удачи (src/game/tree.ts, unresolved) — как на экране встречи */
  private roadHold(room: Room): string | null {
    if (this.fighting(room)) return 'Сначала закончите бой.'
    const at = this.here(room)
    const tree = at?.loc === 'doroga' ? treeAt('doroga', at.n) : undefined
    const what = at && tree ? unresolved(tree, `doroga:${at.n}`, room.state.claimed ?? []) : null
    return what === 'fight' ? 'На партию нападают — сначала бой.' : what === 'dice' ? 'Сначала бросьте кубик по списку.' : what === 'effects' ? 'Сначала примите последствия.' : what === 'luck' ? 'Сначала проверьте удачу.' : null
  }

  /** Запомнить связку-атмосферу: следующая не повторит её */
  private mood(room: Room, line: string): string {
    if (line) room.script = { ...room.script, lastFlavor: line }
    return line
  }

  /** Кто перед партией: противники идущего боя или видимые противники и персонажи сцены (засады за выбором не называем) */
  private sceneView(room: Room): SceneView | null {
    const combat = room.state.combat
    if (combat && !combat.finished) {
      const count = new Map<string, number>()
      for (const m of combat.monsters) if (!m.dead && !m.fled && idx.monsterById.has(m.monsterId)) count.set(m.monsterId, (count.get(m.monsterId) ?? 0) + 1)
      return { foes: [...count].map(([id, n]) => ({ id, count: n })), npcs: [], fighting: true }
    }
    const at = this.here(room)
    if (!at) return null
    const f = foesAt(at.loc, at.n, room.state.claimed ?? [])
    return { foes: f.visible.map((x) => ({ id: x.id, count: x.count })), npcs: f.npcs.map((id) => idx.monsterById.get(id)?.name ?? id), fighting: false }
  }

  /** Идёт бой, а реплика не про него: чей ход, кто против партии и как ходить словами */
  private fightReply(room: Room): string {
    const c = room.state.combat!
    const foes = c.monsters.filter((m) => !m.dead && !m.fled).map((m) => m.name)
    const waiting = room.state.heroes.filter((h) => isConscious(h) && !c.acted.includes(h.uid) && !c.escaped.includes(h.uid)).map((h) => h.name)
    const turn = c.turn === 'heroes' ? `ход героев${waiting.length ? ` — ещё не ходили: ${waiting.join(', ')}` : ''}` : 'ход монстров'
    return `Идёт бой, раунд ${c.round}, ${turn}. Противники: ${foes.join(', ') || '—'}. ${FIGHT_HINT}`
  }

  /** Приветствие и помощь: что умеет ведущий и где сейчас партия */
  private helpReply(room: Room, hello: boolean): string {
    const where = room.state.heroes.length ? this.whereReply(room).split('\n')[0] : 'Партия ещё не собрана: героев выбирают на экране «Партия».'
    return `${hello ? 'Приветствую, искатели приключений! ' : ''}${HELP_TEXT}\n\n${where}`
  }

  /** Одна реплика: разведка, приветствие, помощь, «где мы» и вопрос — целиком; остальное по действиям («берём монеты и
   *  идём в 5»). Что не разобрано — в «решение стола» */
  private handleText(room: Room, t: { author: string; text: string; playerId?: string }, unmatched: { author: string; text: string }[]): void {
    // разведка заклинанием ждёт номера помещений: «зло 7, 12», «разведка 5»
    const sense = room.script.sense && t.text.match(/^\s*(?:зло|чу[юя]|чувств\S*|разведк\S*|тень|душ\S*)(?![а-яё])[^\d]*(\d[\d\s,и]*)/i)
    if (sense) { this.say(room, senseReply(room, [...new Set(sense[1].match(/\d+/g)!.map(Number))])); return }
    const text = t.text.trim()
    // «спасибо», «ого» — ни действия, ни вопроса: ведущий не отвечает
    if (SMALLTALK.test(text)) return
    const hello = HELLO.test(text) && stems(text.replace(HELLO, '')).length <= 1
    if (hello || HELP.test(text)) { this.understood(room); this.say(room, this.helpReply(room, hello)); return }
    // «да», «нет», «соглашаемся» — на что именно, решают варианты сцены: подходит один — он, иначе ведущий их называет
    if (YESNO.test(text)) { this.understood(room); if (!this.pressByWords(room, text, t.playerId, true)) this.yesNo(room); return }
    // «куда можно пойти», «что поблизости», «покажи карту», «в путь» — выходы локации или известные места карты
    if (ROUTES.test(text) && !this.fighting(room)) { this.understood(room); this.routes(room, t.playerId); return }
    if (WHERE.test(text)) { this.understood(room); this.say(room, this.whereReply(room)); return }
    if (QUESTION.test(text)) { this.understood(room); this.answer(room, text, t.playerId); return }
    // в режиме «когда все готовы» реплики приходят ведущему, когда готовы все: ход уже согласован командой
    const agreed = room.turnMode === 'ready'
    const wasFighting = this.fighting(room)
    // ходы боя из одной реплики («Конан бьёт гнолла, Мерлин стреляет») — одним ответом: в конце — чей теперь ход
    const told: string[] = []
    const tell = (tail = true) => { if (told.length) { this.say(room, [...told.splice(0), ...(tail ? [fightTail(room)] : [])].join('\n')); this.ctx.stateChanged(room) } }
    // в бою реплика делится по ходам: «Конан и Бильбо бьют гнолла» — один ход двоих, а не два действия
    for (const clause of wasFighting ? fightClauses(text) : clauses(text)) {
      // «Ладно», «ну», «привет» перед делом — междометия без действия
      if (!stems(clause).length || (HELLO.test(clause) && stems(clause.replace(HELLO, '')).length <= 1)) continue
      // идёт бой: ход, названный словами, выполняется теми же командами, что и кнопки экрана «Бой» (server/gm/fight.ts);
      // номер своего помещения по-прежнему перечитывает сцену
      const own = roomNumber(clause)
      if (this.fighting(room) && !(own !== null && own === room.state.room)) {
        this.understood(room)
        // бой, начатый этой же репликой («деремся и идём дальше»), уже объявлен — остальное потом
        if (!wasFighting) return
        const done = fightByWords(room, clause, t.playerId)
        if (done) { told.push(...done); this.fightSaid = true; continue }
        // реплика не про бой — одного ответа на ход достаточно; подряд — коротко: всё сказано реплику назад
        if (!this.fightSaid) {
          const again = /^(?:Идёт бой|Бой ещё идёт)/.test([...room.chat].reverse().find((m) => m.from === 'gm')?.text ?? '')
          this.say(room, again ? `Бой ещё идёт. ${fightStatus(room)}` : this.fightReply(room))
          this.fightSaid = true
        }
        continue
      }
      // «бьём и идём дальше»: бой решён ударом и тут же закрыт — подсказка «скажите „завершаем бой“» не нужна
      tell(!this.closesFight(room, clause))
      if (this.handleClause(room, clause, t.playerId, agreed)) this.understood(room)
      else unmatched.push({ author: t.author, text: clause })
    }
    tell()
  }
  /** в этом ходе ведущий уже сказал, что идёт бой */
  private fightSaid = false

  /** Бой решён, но не закрыт (итог и трофеи ждут на экране боя), а реплика его закрывает: «завершаем бой», «идём дальше» */
  private closesFight(room: Room, clause: string): boolean {
    return !!room.state.combat?.finished && (finishWords(clause) || ONWARD.test(clause))
  }

  /** Одно действие реплики. Порядок — от точного к общему: номер и названное направление; вариант книги; выход из
   *  локации и путь по карте; отдых, лавка, лечение; «осмотреться»; выходы и «решение стола» по словам; «идём дальше» */
  private handleClause(room: Room, clause: string, playerId: string | undefined, agreed: boolean): boolean {
    const s = room.state
    if (this.closesFight(room, clause)) { this.finishFight(room, playerId); return true }
    // а удар по уже решённому бою — напоминание, чем он кончился
    if (s.combat?.finished && ['attack', 'flee', 'skip', 'melee', 'endTurn', 'monsters'].includes(fightIntent(clause) ?? '')) {
      if (!this.fightSaid) this.say(room, finishedLine(s.combat))
      this.fightSaid = true
      return true
    }
    const num = roomNumber(clause)
    // «идём направо», «в дверь налево» — выход по плану локации; без названного направления — после вариантов книги
    const way = num === null && s.locationId ? wayTarget(exitsView(room), clause) : null
    if (way?.strong) { this.takeWay(room, way.found, playerId, agreed); return true }
    if (num !== null && s.locationId) { this.goRoom(room, num, playerId, agreed); return true }
    // в пути — только встречи, которые выпали партии
    if (num !== null && s.pendingRoad.includes(num)) { this.presentParagraph(room, 'doroga', num, playerId); return true }
    if (num !== null) { this.say(room, s.pendingRoad.length ? `Встречи в пути: ${s.pendingRoad.map((x) => `§ ${x}`).join(', ')}.` : 'Сначала войдите в локацию с карты, потом назовите номер помещения.'); return true }
    // вариант книги, названный словами: «освобождаем пленника», «деремся», «берём монеты»
    if (this.pressByWords(room, clause, playerId, true)) return true
    // «назад», «налево» на карте: стороны света там выбирают дорогой, а не словом
    if (!s.locationId && WAY_WORDS.some(([re]) => re.test(clause)) && !placesNamed(clause, s, room.world ?? { image: '', width: 0, height: 0, nodes: [], edges: [] }).found.length) { this.act(room, playerId, { t: 'next' }); return true }
    if (s.locationId && LEAVE.test(clause)) { this.propose(room, playerId, agreed, LEAVE_OFFER, 'предлагает покинуть локацию'); return true }
    if (this.placeByWords(room, clause, playerId, agreed)) return true
    if (REST.test(clause)) { this.restReply(room); return true }
    if (SHOP.test(clause)) { this.say(room, servicesReply(s, room.world)); return true }
    if (HEAL.test(clause)) { this.say(room, this.healReply(room)); return true }
    if (WAIT.test(clause)) { this.say(room, 'Вы ждёте. Ничего не меняется: время в книге идёт только с дорогой и отдыхом — решать вам.'); return true }
    if (s.locationId && s.room != null && SEARCH.test(clause)) { this.act(room, playerId, { t: 'search' }); return true }
    if (LOOK.test(clause)) { this.look(room, playerId); return true }
    // выходы и кнопки «решения стола» по словам
    if (this.pressByWords(room, clause, playerId, false)) return true
    if (way) { this.takeWay(room, way.found, playerId, agreed); return true }
    // «давай внутрь», «заходим» у входа в локацию — в неё и идём
    if (s.locationId && s.room == null && ENTER.test(clause)) { this.takeWay(room, exitsView(room), playerId, agreed); return true }
    const node = room.world?.nodes.find((x) => x.id === s.worldNodeId)
    if (!s.locationId && node?.locationId && ENTER.test(clause)) { this.propose(room, playerId, agreed, { label: `🚪 Войти: ${node.name}`, action: { t: 'enter' } }, `предлагает войти: ${node.name}`); return true }
    if (!s.locationId && room.world && TRAVEL.test(clause) && /(^|\s)(?:в|во|к|ко|на|до)\s+\S/i.test(clause)) {
      const known = placesNamed(clause, s, room.world).known.filter((x) => x.id !== s.worldNodeId)
      this.say(room, `Такого места на вашей карте нет.${known.length ? ` Известные места: ${known.map((x) => x.name).join(', ')}.` : ''} Остановиться можно и на кресте дороги — на экране «Карта».`)
      return true
    }
    // «идём дальше», «пошли» без названного выхода — ведущий называет, куда можно идти; «отступаем», «убегаем» вне
    // боя — туда же: назад по плану или прочь из локации
    if (ONWARD.test(clause) || RETREAT.test(clause)) { this.act(room, playerId, { t: 'next' }); return true }
    // «деремся», «берём» — а книга здесь не предлагает ни боя, ни находки: так и сказать, без кубиков
    const kinds = intentKinds(clause)
    if (!s.combat && finishWords(clause) && kinds.has('fight')) { this.say(room, 'Боя сейчас нет: закрывать нечего.'); return true }
    if (kinds.has('fight')) { this.say(room, this.sceneView(room)?.foes.length ? 'Бой начинается кнопкой «Бой» под сценой.' : 'Драться здесь не с кем: противников не видно.'); return true }
    if (TAKE.test(clause.toLowerCase().replace(/ё/g, 'е'))) { this.say(room, 'Взять здесь нечего: книга ничего не предлагает.'); return true }
    return false
  }

  /** Реплику поняли: счёт непонятых подряд обнуляется */
  private understood(room: Room): void {
    if (room.script.misses) room.script = { ...room.script, misses: 0 }
  }

  /** Выполнить действие и сказать, если оно не удалось (идёт бой, не хватает монет) */
  private act(room: Room, playerId: string | undefined, a: ScriptAction): void {
    try { this.apply(room, playerId ?? '', a) } catch (e) {
      if (!(e instanceof GameError) && !(e instanceof Error && e.name === 'GameError')) throw e
      this.say(room, (e as Error).message)
    }
    this.ctx.stateChanged(room)
  }

  /** Решение за всю партию, названное словами (покинуть локацию, отправиться в путь): один за столом или ход уже
   *  согласован — выполняется сразу; иначе это предложение команде — кнопка и голос за неё (server/votes.ts) */
  private propose(room: Room, playerId: string | undefined, agreed: boolean, offer: Offer, what: string): void {
    if (agreed || !playerId || !this.ctx.voting(room)) { this.act(room, playerId, offer.action); return }
    const msg = this.say(room, `${room.players.get(playerId)?.name ?? 'Игрок'} ${what}.`, [offer])
    this.ctx.vote(room, playerId, msg.id, msg.choices![0].id)
  }

  /** Место на карте, названное словами: «идём в Северный Форт» — в путь, «заходим в Золотой Город» — войти.
   *  Из локации к другому месту — сначала выйти */
  private placeByWords(room: Room, clause: string, playerId: string | undefined, agreed: boolean): boolean {
    const s = room.state
    if (!room.world) return false
    const { found } = placesNamed(clause, s, room.world)
    if (!found.length) return false
    if (s.locationId) {
      const loc = idx.locationById.get(s.locationId)
      if (!TRAVEL.test(clause) || found.every((f) => f.node.locationId === s.locationId)) return false
      this.say(room, `Сначала покиньте локацию «${loc?.name ?? ''}» — тогда и в путь.`, [LEAVE_OFFER])
      return true
    }
    const offer = (f: (typeof found)[number]): Offer => (f.node.id === s.worldNodeId
      ? { label: `🚪 Войти: ${f.node.name}`, action: { t: 'enter' } }
      : { label: `🧭 В путь: ${f.node.name} (${cellsWord(f.cells)})`, action: { t: 'travel', to: f.node.id } })
    if (found.length > 1) { this.say(room, 'Уточните, куда именно:', found.map(offer)); return true }
    const f = found[0]
    this.propose(room, playerId, agreed, offer(f), f.node.id === s.worldNodeId ? `предлагает войти: ${f.node.name}` : `предлагает отправиться в путь: ${f.node.name}, ${cellsWord(f.cells)}`)
    return true
  }

  /** «Отдыхаем», «в трактир»: где есть трактир — кнопка суток отдыха с ценой; где нет — куда за ним идти */
  private restReply(room: Room): void {
    const s = room.state
    const here = s.locationId
    if (here && (SERVICES[here] ?? []).includes('tavern')) {
      this.say(room, `В трактире можно отдохнуть: ${REST_TERMS}. На несколько суток — на экране «Лавка», вкладка «Трактир».`, [{ label: 'Отдохнуть сутки', action: { t: 'rest' } }])
    } else {
      const where = servicesReply(s, room.world)
      this.say(room, where.includes(REST_TERMS) ? where : `${where} Отдыхают в трактире: ${REST_TERMS}.`)
    }
  }

  /** «Лечимся»: кто из героев умеет лечить и чем ещё восстановить жизни */
  private healReply(room: Room): string {
    const healers = room.state.heroes.filter((h) => isConscious(h) && h.spellbook.some((id) => idx.spell(id).effect.type === 'heal'))
    const who = healers.length ? `Лечить умеет: ${healers.map((h) => `${h.name} (мана ${h.mana}/${h.maxMana})`).join(', ')} — заклинание в листе героя на экране «Партия».` : 'Лечащих заклинаний в партии нет.'
    return `${who} Ещё жизни возвращают отдых в трактире (${REST_TERMS}) и целебные бутылки.`
  }

  /** «Осмотреться»: сцена заново; у входа и во дворе — выходы; на карте — где партия */
  private look(room: Room, playerId?: string): void {
    const at = this.here(room)
    if (at) { this.presentParagraph(room, at.loc, at.n, playerId); return }
    const loc = room.state.locationId ? idx.locationById.get(room.state.locationId) : null
    const views = exitsView(room)
    if (loc && views.length) this.say(room, `${room.state.room == null ? `Вы у входа в локацию «${loc.name}».` : 'Вы на перепутье.'} ${describeExits(views)}`, exitOffers(views))
    else this.say(room, this.whereReply(room))
  }

  /** Вопрос: что перед партией — сцена заново; о героях, монетах, лавке, монстре — из состояния игры; иначе — из текста сцены */
  private answer(room: Room, question: string, playerId?: string): void {
    if (this.fighting(room) && /чей ход|кто ходит|чья очередь|какой (?:сейчас )?раунд|кто сейчас/i.test(question)) { this.say(room, this.fightReply(room)); return }
    if (LOOK_QUESTION.test(question) && !this.fighting(room)) { this.look(room, playerId); return }
    // на карте: сколько идти до названного места; место, которого на карте партии ещё нет
    if (!room.state.locationId && room.world) {
      const named = placesNamed(question, room.state, room.world).found.filter((f) => f.node.id !== room.state.worldNodeId)
      if (named.length) { this.say(room, named.map((f) => `До места «${f.node.name}» — ${cellsWord(f.cells)}: столько же дней пути пешком.`).join(' '), named.map((f) => this.travelOffer(f))); return }
      const seen = knownNodes(room.world, room.state).known
      const hidden = placesMentioned(question, room.world).filter((x) => !seen.has(x.id))
      if (hidden.length) { this.say(room, `«${hidden[0].name}»: на вашей карте этого места пока нет — карта открывается по дороге. ${mapReply(room.state, room.world).text}`); return }
    }
    const known = stateAnswer(question, room.state, room.world, this.sceneView(room))
    this.say(room, known ?? this.answerFromScene(room, question))
  }

  private travelOffer(f: PlaceMatch): Offer {
    return { label: `🧭 В путь: ${f.node.name} (${cellsWord(f.cells)})`, action: { t: 'travel', to: f.node.id } }
  }

  /** «Куда можно пойти»: в локации — выходы, на карте — известные места и сколько до них клеток */
  private routes(room: Room, playerId?: string): void {
    const s = room.state
    if (s.locationId || !room.world || this.roadHold(room)) { this.act(room, playerId, { t: 'next' }); return }
    const m = mapReply(s, room.world)
    const node = room.world.nodes.find((x) => x.id === s.worldNodeId)
    const enter: Offer[] = node?.locationId && !s.ruined?.includes(node.locationId) && !s.pendingRoad.length ? [{ label: `🚪 Войти: ${node.name}`, action: { t: 'enter' } }] : []
    this.say(room, m.text, [...enter, ...m.places.slice(0, 4).map((f) => this.travelOffer(f))])
  }

  /** «Да», «нет», «соглашаемся» без подходящего варианта: назвать варианты книги в этой сцене */
  private yesNo(room: Room): void {
    const book = this.openChoices(room).filter((c) => c.action.t === 'node')
    if (book.length) this.say(room, 'На что именно? Варианты книги в этой сцене:', book.map((c) => ({ label: c.label, action: c.action })))
    else this.say(room, 'Соглашаться и отказываться здесь не с чем: выбора книга не предлагает.')
  }

  /** Кнопки текущей сцены, которые ещё не нажаты: от сообщения, открывшего сцену, до последнего (новые — первыми).
   *  Одно и то же действие в нескольких сообщениях (выход назван снова) — одна, самая новая кнопка */
  private openChoices(room: Room): { msg: ChatMessage; id: string; label: string; action: ScriptAction }[] {
    const gm = room.chat.filter((m) => m.from === 'gm' && m.choices?.length)
    const start = room.script.scene ? gm.findIndex((m) => m.id === room.script.scene) : -1
    const live = (m: ChatMessage) => m.choices!.filter((c) => !m.used?.includes(c.id) && room.choiceActions[c.id])
    // сцена не отмечена (старое сохранение) или её сообщение уже вытеснено из чата — последнее сообщение с кнопками
    const pool = start >= 0 ? gm.slice(start).reverse() : gm.reverse().filter((m) => live(m).length).slice(0, 1)
    const seen = new Set<string>()
    const out: { msg: ChatMessage; id: string; label: string; action: ScriptAction }[] = []
    for (const msg of pool) for (const c of live(msg)) {
      const action = room.choiceActions[c.id].action
      const key = JSON.stringify(action)
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ msg, id: c.id, label: c.label, action })
    }
    return out
  }

  /** Где партия и что здесь не доделано: непройденные помещения, невыбранные варианты, незаконченный бой, состояние героев */
  private whereReply(room: Room): string {
    const s = room.state
    const lines: string[] = []
    const loc = s.locationId ? idx.locationById.get(s.locationId) : null
    if (loc) {
      const visited = new Set(s.visited[loc.id] ?? [])
      const left = loc.paragraphs.map((p) => p.n).filter((x) => !visited.has(x))
      const views = exitsView(room)
      // по размеченному плану непройденные номера не называем — только выходы оттуда, где стоит партия
      const at = s.room == null ? ', у входа' : isYard(s.room) ? `, ${roomOf(idx.planById.get(loc.id)!, s.room)?.kind ?? 'двор'}` : `, помещение ${s.room}`
      if (views.length) lines.push(`Вы в локации «${loc.name}»${at}, день ${s.day}. Пройдено ${[...visited].filter((x) => x > 0).length} из ${loc.paragraphs.length}. ${describeExits(views)}`)
      else lines.push(`Вы в локации «${loc.name}»${room.script.n != null ? `, помещение ${room.script.n}` : ''}, день ${s.day}. Пройдено ${visited.size} из ${loc.paragraphs.length}${left.length ? `, не пройдены: ${ranges(left)}` : ', все помещения пройдены'}.`)
      if (room.script.n != null) {
        const P = `${loc.id}:${room.script.n}`
        const tree = treeAt(loc.id, room.script.n)
        const claimed = s.claimed ?? []
        const choices = tree ? openChoices(tree, P, claimed) : []
        const fights = tree ? openNodes(tree, P, claimed).filter((x) => canFightHints(x.hints) && !hasResult(P, x.id, claimed, 'won')) : []
        if (choices.length) lines.push(`Здесь ещё не выбрано: ${choices.map((c) => `«${shown(c.label ?? '')}»`).join(', ')}.`)
        if (fights.length) lines.push(`Не выигран бой: ${fights.flatMap((x) => (x.hints!.monsters ?? []).filter((m) => !idx.monsterById.get(m)?.special).map((m) => idx.monster(m).name)).join(', ')}.`)
      }
    } else {
      const node = room.world?.nodes.find((x) => x.id === s.worldNodeId)
      lines.push(`Партия на карте: ${node?.name ?? '—'}, день ${s.day}.${s.pendingRoad.length ? ` Встречи в пути: ${s.pendingRoad.map((x) => `§ ${x}`).join(', ')}.` : ' Войдите в локацию или выберите путь на карте.'}`)
    }
    if (s.combat && !s.combat.finished) lines.push(`Идёт бой. ${fightStatus(room)}`)
    lines.push(...this.reminders(room))
    return lines.join('\n')
  }

  /** Вернулись за стол после перерыва: на чём остановились. Раз в RECAP_AFTER_MS, когда партия уже в игре */
  recap(room: Room, now = Date.now()): void {
    if (room.gm !== 'script' || !room.state.heroes.length) return
    const last = room.chat.at(-1)?.t ?? 0
    if (!last || now - last < RECAP_AFTER_MS || now - (room.script.recapAt ?? 0) < RECAP_AFTER_MS) return
    room.script = { ...room.script, recapAt: now }
    const hours = Math.floor((now - last) / 3_600_000)
    const ago = hours >= 48 ? `${Math.floor(hours / 24)} ${plural(Math.floor(hours / 24), 'день', 'дня', 'дней')}` : `${hours} ${plural(hours, 'час', 'часа', 'часов')}`
    const at = this.here(room)
    const offers: Offer[] = [...(at ? [{ label: '👁 Осмотреться', action: { t: 'look' } as ScriptAction }] : []), { label: '🧭 Где мы', action: { t: 'where' } }]
    this.say(room, `С возвращением! Прошло ${ago}. На чём остановились:\n${this.whereReply(room)}\n${vitalsReply(room.state.heroes)}`, offers)
    this.ctx.persist(room)
  }

  /** Напоминания-рефери (src/game/referee.ts) */
  private reminders(room: Room): string[] {
    return reminders(room.state)
  }

  /** Напоминания после хода — только вне боя и только когда они изменились */
  private remind(room: Room): void {
    if (room.state.combat && !room.state.combat.finished) return
    const text = this.reminders(room).join('\n')
    if (text === (room.script.reminded ?? '')) return
    room.script = { ...room.script, reminded: text }
    // системное сообщение, а не реплика ведущего: не заслоняет сцену и кнопки
    if (text) this.ctx.chat(room, { from: 'system', author: 'Напоминание', text })
  }

  /** Ответ на вопрос по сцене: фразы открытых этапов, в которых есть слова вопроса; иначе — честное «в книге нет» */
  private answerFromScene(room: Room, question: string): string {
    const at = this.here(room)
    if (!at) return 'Об этом мне сказать нечего: партия не в помещении. Напишите «где мы» или «помощь».'
    const tree = treeAt(at.loc, at.n)
    // вопросительные слова — и с отрезанным окончанием («сколько» → «скольк»)
    const asking = new Set([...QUESTION_WORDS, ...[...QUESTION_WORDS].flatMap((w) => stems(w))])
    const qs = stems(question.replace(/\?/g, ' ')).filter((w) => !asking.has(w))
    const sentences = (tree ? openNodes(tree, `${at.loc}:${at.n}`, room.state.claimed ?? []) : []).flatMap((x) => shown(nodeText(x)).split(/(?<=[.!?…])\s+/)).filter((x) => x.trim())
    const scored = sentences.map((sent) => ({ sent, score: stems(sent).filter((l) => qs.some((q) => sameStem(q, l))).length })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score)
    // «что они делают?», «сколько их?», «что происходит?» — вопрос без предмета: ответ — начало сцены
    const vague = /^(?:дел|происход|случ|вид|хот|хоч|говор|сказ|сто[ия]|сид|жд|мног|предлага|нужн)/
    if (!scored.length && sentences.length && qs.every((w) => vague.test(w))) return `По книге: «${sentences.slice(0, 2).map((x) => x.trim()).join(' ')}»`
    if (!scored.length) return 'В книге об этом ничего нет — решайте по смыслу или спросите иначе («помощь» — о чём можно спросить).'
    return `По книге: «${scored.slice(0, 2).map((x) => x.sent.trim()).join(' ')}»`
  }

  /** Кнопка сцены, названная словами, нажимается от имени игрока (в режиме «когда все готовы» — голос за неё).
   *  Несколько подходящих — уточнение. book — только варианты книги (бой, находки, выбор), без выходов и «решения стола»:
   *  они сверяются позже, после слов «выходим из города» и «идём в …». Ничего не подошло — false */
  private pressByWords(room: Room, text: string, playerId: string | undefined, book: boolean): boolean {
    const choices = this.openChoices(room).filter((c) => GENERIC.has(c.action.t) !== book)
    const m = matchChoice(text, choices)
    if (!m) return false
    if (m.among) {
      const among = choices.filter((c) => m.among!.includes(c.id))
      this.say(room, 'Уточните, что именно:', among.map((c) => ({ label: c.label, action: c.action })))
      return true
    }
    const c = choices.find((x) => x.id === m.pick)!
    if (!playerId) return false
    if (this.ctx.voting(room)) this.ctx.vote(room, playerId, c.msg.id, c.id)
    else this.choose(room, playerId, c.msg.id, c.id)
    return true
  }

  /** Действия, которых в книге нет, решает стол: проверка удачи, кубик, да или нет — как у живого ведущего. Сначала —
   *  то, что книга здесь предлагает (её варианты и «куда идти»), потом кубики. Подсказка звучит один раз: на вторую
   *  непонятую реплику подряд ведущий отвечает короче */
  private tableDecision(room: Room, texts: { author: string; text: string }[]): void {
    const what = texts.map((t) => `${t.author}: «${t.text.slice(0, 120)}»`).join('; ')
    const misses = (room.script.misses ?? 0) + 1
    room.script = { ...room.script, misses }
    const at = this.here(room)
    const tree = at ? treeAt(at.loc, at.n) : undefined
    const claimed = room.state.claimed ?? []
    const open = at && tree ? openNodes(tree, `${at.loc}:${at.n}`, claimed) : []
    // варианты книги в этой сцене (без боя, который уже идёт или кончен, — его кнопки nodeOffers не даёт)
    const book = at ? fresh(room, open.flatMap((x) => nodeOffers(at.loc, at.n, x, claimed, new Set(open.map((o) => o.id)), room.state.heroes))).slice(0, 4) : []
    const offers: Offer[] = [
      ...book,
      room.state.locationId ? { label: '🚪 Куда идти', action: { t: 'next' } } : { label: '🧭 Где мы', action: { t: 'where' } },
      ...[8, 12, 16].map((target) => ({ label: `🎲 Проверка удачи ${target}${target === 8 ? ' (легко)' : target === 16 ? ' (трудно)' : ''}`, action: { t: 'check', target } as ScriptAction })),
      { label: '🎲 Бросить к6', action: { t: 'die', sides: 6 } },
      { label: '👍 Стол решает: да', action: { t: 'decide', yes: true } },
      { label: '👎 Стол решает: нет', action: { t: 'decide', yes: false } },
    ]
    const hint = misses === 1
      ? ' Решите за столом, как с живым ведущим: удача, кубик или общее решение.'
      : misses === 2 ? ' Что я понимаю — напишите «помощь».' : ''
    this.say(room, `${what} — в книге такого действия нет.${hint}`, offers)
  }

  /** Нажата кнопка-вариант */
  choose(room: Room, playerId: string, messageId: string, choiceId: string): void {
    const rec = room.choiceActions[choiceId]
    const msg = room.chatById(messageId)
    if (!rec || rec.messageId !== messageId || !msg) throw new GameError('Этот вариант уже недоступен')
    if (msg.used?.includes(choiceId)) throw new GameError('Этот вариант уже выбран')
    msg.used = [...(msg.used ?? []), choiceId]
    this.ctx.updateChat(room, msg)
    const label = msg.choices?.find((c) => c.id === choiceId)?.label ?? ''
    const who = room.players.get(playerId)?.name ?? 'Игрок'
    // значок кнопки в реплику игрока не идёт (эмодзи в интерфейсе нет: src/ui/glyph.ts рисует их только на кнопках)
    this.ctx.chat(room, { from: 'player', author: who, text: `Выбор: ${label.replace(/^(?:▸|⚔|🎲|🗝|⏪|👁|👍|👎|🚪|🧭|📜|🏹)\uFE0F?\s*/u, '')}`, toGm: true, playerId })
    try {
      const once = rec.action.once
      if (once && room.script.taken?.includes(once)) throw new GameError('Это уже сделано')
      this.apply(room, playerId, rec.action)
      if (once) room.script.taken = [...(room.script.taken ?? []), once]
    } catch (e) {
      if (!(e instanceof GameError) && !(e instanceof Error && e.name === 'GameError')) throw e
      // действие не удалось (не хватает монет и т.п.) — вариант снова доступен
      msg.used = (msg.used ?? []).filter((x) => x !== choiceId)
      this.ctx.updateChat(room, msg)
      this.say(room, (e as Error).message)
    }
    this.ctx.stateChanged(room)
  }

  private apply(room: Room, playerId: string, a: ScriptAction): void {
    const s = room.session()
    const hero = this.actor(room, playerId)
    const needHero = () => { if (!hero) throw new GameError('В партии нет живых героев'); return hero }
    switch (a.t) {
      case 'node':
      case 'branch': {
        // кнопки до 2026-10-20 ссылались на ветку seg — у дерева из старой разметки это этап с тем же номером
        const id = a.t === 'node' ? a.id : String(a.seg)
        const tree = treeAt(a.loc, a.n)
        const node = tree && findNode(tree, id)
        if (!tree || !node || node.on !== 'choice') throw new GameError('Вариант не найден')
        const P = `${a.loc}:${a.n}`
        const before = new Set(openNodes(tree, P, room.state.claimed).map((x) => x.id))
        if (before.has(id)) throw new GameError('Этот вариант уже выбран')
        if (!before.has(parentOf(tree, id)?.id ?? '')) throw new GameError('Этот вариант пока недоступен')
        // последствия выбранного варианта (плата, урон) — сразу и до отметки: не хватило монет — вариант остаётся
        const done: Record<string, string[]> = {}
        if (node.effects?.length && !node.effects.some(deadlyEffect)) done[id] = s.bookEffects(`${P}:${id}`, this.actor(room, playerId)?.uid)
        s.bookMark(`${P}:${id}`, 'open')
        this.sayNodes(room, a.loc, a.n, [], openNodes(tree, P, room.state.claimed).filter((x) => !before.has(x.id)), [], playerId, true, done)
        return
      }
      case 'pass': {
        const tree = treeAt(a.loc, a.n)
        const node = tree && findNode(tree, a.id)
        const P = `${a.loc}:${a.n}`
        if (!tree || !node?.passWith) throw new GameError('Вариант не найден')
        const holder = room.state.heroes.find((x) => !x.status.dead && x.inventory.some((e) => e.kind === 'item' && e.ref === node.passWith))
        if (!holder) throw new GameError(`Ни у кого нет предмета «${itemName('item', node.passWith)}»`)
        const before = new Set(openNodes(tree, P, room.state.claimed).map((x) => x.id))
        s.bookMark(`${P}:${a.id}`, 'ok')
        this.sayNodes(room, a.loc, a.n, [`${holder.name} пускает в ход: ${itemName('item', node.passWith)}.`], openNodes(tree, P, room.state.claimed).filter((x) => !before.has(x.id)), [], playerId)
        return
      }
      case 'effects': {
        const lines = s.bookEffects(`${a.loc}:${a.n}:${a.id}`, a.heroUid)
        this.say(room, lines.join(' '))
        return
      }
      case 'duel': {
        const h = needHero()
        const from = room.state.log.length
        const won = s.finalDuelAttack(h.uid)
        const said = room.state.log.slice(from).map((e) => e.text).join(' ')
        if (won) {
          // победа открывает этап «Если попадаете в Черного мага»
          const tree = treeAt('zamok-chernogo-maga', 13)
          const opened = tree ? revealedBy(tree, 'zamok-chernogo-maga:13', room.state.claimed ?? [], 'zamok-chernogo-maga:13:a:won') : []
          this.sayNodes(room, 'zamok-chernogo-maga', 13, [said, 'Победа! Чёрный маг повержен.'], opened, [], playerId)
        } else this.say(room, said, [{ label: '⚔ Атаковать Чёрного мага (удача 15)', action: { t: 'duel' } }, { label: 'Выпить из фонтана', action: { t: 'fountain' } }])
        return
      }
      case 'fountain':
        s.drinkFountain()
        this.say(room, room.state.log.at(-1)?.text ?? 'Партия пьёт из фонтана.')
        return
      case 'item': {
        const h = needHero()
        s.giveItem(h.uid, a.kind, a.id, a.qty ?? 1)
        this.say(room, `${h.name} берёт: ${itemName(a.kind, a.id)}${(a.qty ?? 1) > 1 ? ` ×${a.qty}` : ''}.`)
        return
      }
      case 'roll': {
        const tree = treeAt(a.loc, a.n)
        const P = `${a.loc}:${a.n}`
        // кнопки до 2026-10-20: список block части seg
        const node = tree && (a.id !== undefined ? findNode(tree, a.id) : allNodes(tree).find((x) => !!x.dice && diceKey(x) === `${a.seg}:${a.block}`))
        const d = node?.dice
        if (!tree || !node || !d) throw new GameError('Список не найден')
        const r = s.rollDie(d.sides, 'Бросок по списку')
        const hit = (node.then ?? []).find((c) => rollOf(c)?.includes(r))
        if (d.repeat) {
          // список «для каждого» бросают много раз; награда исхода — своя у каждого варианта и берётся один раз
          const ambush = hit ? this.ambushIn(room, P, [hit]) : undefined
          this.say(room, `Выпало ${r}: ${hit ? shown(nodeText(hit) || hit.label || '') : 'ничего не происходит'}`, hit ? fresh(room, nodeOffers(a.loc, a.n, hit, room.state.claimed ?? [], new Set(), room.state.heroes)).filter((o) => !(ambush && o.action.t === 'fight')) : [])
          if (ambush) this.startAmbush(room, a.loc, a.n, ambush, playerId)
          return
        }
        // бросок по списку — один раз (иначе перебрасывали бы до награды)
        s.claim(`${P}:${diceKey(node)}:roll=${r}`)
        const opened = revealedBy(tree, P, room.state.claimed ?? [], `${P}:${diceKey(node)}:roll=${r}`)
        if (!opened.length) { this.say(room, `Выпало ${r}: ничего не происходит.`); return }
        this.sayNodes(room, a.loc, a.n, [], opened.map((x, i) => (i === 0 && x === hit ? { ...x, on: { roll: [r] } } : x)), [], playerId)
        return
      }
      case 'luck': {
        const h = needHero()
        const tree = a.loc !== undefined && a.n !== undefined ? treeAt(a.loc, a.n) : undefined
        const id = a.id ?? (a.seg !== undefined ? String(a.seg) : undefined)
        const node = tree && id !== undefined ? findNode(tree, id) : undefined
        const P = `${a.loc}:${a.n}`
        const before = tree ? new Set(openNodes(tree, P, room.state.claimed).map((x) => x.id)) : new Set<string>()
        const r = s.luckCheck(h.uid, a.target, node ? `${P}:${node.id}` : undefined)
        const head = `${h.name} испытывает удачу (${a.target}): к18 = ${r.roll}${r.luck ? ` + ${r.luck}` : ''} — ${r.ok ? 'удача!' : 'неудача.'}`
        if (!tree || !node) { this.say(room, head); return }
        // исходы этой проверки и последствие провала из текста этапа
        // у дерева, размеченного вручную, последствие провала — effects этапа fail; у старой разметки — из текста
        const hand = !!idx.locationById.get(a.loc!)?.paragraphs.find((x) => x.n === a.n)?.tree
        const pen = r.ok || hand ? null : luckPenalty([node.label ?? '', nodeFullText(node)].join(' '), a.target)
        const extra: Offer[] = pen ? [{ label: `Принять последствия: ${pen.text}`, action: { t: 'penalty', heroUid: h.uid, kind: pen.kind, amount: pen.amount } }] : []
        const opened = openNodes(tree, P, room.state.claimed).filter((x) => !before.has(x.id))
        this.sayNodes(room, a.loc!, a.n!, [pen ? `${head} По книге: иначе — ${pen.text}.` : head], opened, extra, playerId)
        return
      }
      case 'game': {
        const h = needHero()
        const tree = treeAt(a.loc, a.n)
        const P = `${a.loc}:${a.n}`
        const node = tree ? findNode(tree, a.id) : undefined
        if (!tree || !node) throw new GameError('Вариант не найден')
        const before = new Set(openNodes(tree, P, room.state.claimed).map((x) => x.id))
        const r = s.diceGame(h.uid, `${P}:${a.id}`)
        const head = `${h.name} играет в кости: ${r.mine} против ${r.theirs} — ${r.won ? 'выигрыш!' : r.mine === r.theirs ? 'ничья, а ничья за соперником.' : 'проигрыш.'}${r.applied ? ` ${r.applied}` : ''}`
        const opened = openNodes(tree, P, room.state.claimed).filter((x) => !before.has(x.id))
        if (opened.length) { this.sayNodes(room, a.loc, a.n, [head], opened, [], playerId); return }
        // ставка применена сразу: соперник, может быть, сыграет ещё
        const again = gamesPlayed(P, a.id, room.state.claimed ?? []) < gameLimit(node) ? [{ label: `🎲 Сыграть ещё раз${stakeLabel(node.hints!.game!)}`, action: { t: 'game', loc: a.loc, n: a.n, id: a.id } as ScriptAction }] : []
        this.say(room, head, again)
        return
      }
      case 'rewind': {
        // «Возврат времени»: отметка провала снимается, кнопка проверки или игры возвращается
        const tree = treeAt(a.loc, a.n)
        const P = `${a.loc}:${a.n}`
        const node = tree ? findNode(tree, a.id) : undefined
        if (!tree || !node || !hasResult(P, a.id, room.state.claimed ?? [], 'fail')) throw new GameError('Эту проверку уже не отыграть назад')
        s.unclaim(`${P}:${a.id}:fail`)
        if (node.hints?.game) s.unclaim((room.state.claimed ?? []).filter((k) => k.startsWith(`${P}:${a.id}:game#`)).at(-1) ?? '')
        this.say(room, 'Время возвращается назад.', fresh(room, nodeOffers(a.loc, a.n, node, room.state.claimed ?? [], new Set(openNodes(tree, P, room.state.claimed ?? []).map((x) => x.id)), room.state.heroes)))
        return
      }
      case 'penalty': {
        const h = room.state.heroes.find((x) => x.uid === a.heroUid)
        if (!h || h.status.dead) throw new GameError('Герой уже выбыл')
        const delta = a.kind === 'death' ? DEAD_AT - h.lives : a.kind === 'half' ? -Math.ceil(Math.max(0, h.lives) / 2) : -(a.amount ?? 0)
        s.adjustLives(h.uid, delta)
        this.say(room, a.kind === 'death' ? `${h.name} погибает.` : `${h.name} теряет ${-delta} ${plural(-delta, 'жизнь', 'жизни', 'жизней')}: осталось ${h.lives}.`)
        return
      }
      case 'fight': {
        // бой привязан к своему этапу (а не к последнему показанному параграфу: в пути их бывает несколько подряд);
        // его итог отметит сессия и откроет исходы этапа
        const at = a.loc && a.n !== undefined && a.id !== undefined ? `${a.loc}:${a.n}:${a.id}` : undefined
        s.startEncounter(a.specs, undefined, at)
        const loc = a.loc ?? room.script.locationId
        const n = a.n ?? room.script.n
        if (loc && n !== null && n !== undefined) room.script.fight = at ? { loc, n, id: a.id } : { loc, n }
        // при встрече игрокам сообщаются только уровень и защита монстра (стр. 18)
        const foes = a.specs.map((x) => { const m = idx.monster(x.monsterId); return `${m.name}${x.count > 1 ? ` ×${x.count}` : ''} (${m.level ?? '—'} ур., защита ${m.defense ?? '—'})` })
        // при первой встрече — как о монстре сказано в Бестиарии (не больше двух за раз)
        const met = new Set(room.script.met ?? [])
        const lore = a.specs.filter((x) => !met.has(x.monsterId)).map((x) => bestiaryLine(x.monsterId)).filter((x): x is string => !!x).slice(0, 2)
        room.script = { ...room.script, met: [...new Set([...met, ...a.specs.map((x) => x.monsterId)])] }
        this.say(room, [`${a.ambush ? 'Нападение! ' : 'Бой! '}Противники: ${foes.join(', ')}. ${FIGHT_HINT}`, ...lore].join('\n\n'))
        return
      }
      case 'coins': {
        const h = needHero()
        s.adjustMoney(h.uid, a.amount)
        this.say(room, `${h.name} забирает ${coinsWord(a.amount)}.`)
        return
      }
      case 'pay': {
        const h = needHero()
        s.adjustMoney(h.uid, -a.amount)
        this.say(room, `${h.name} платит ${coinsWord(a.amount)}.`)
        return
      }
      case 'buy': {
        const h = needHero()
        s.adjustMoney(h.uid, -a.price)
        for (const n of a.bottles) s.giveItem(h.uid, 'bottle', String(n), 1, false)
        this.say(room, `${h.name} платит ${coinsWord(a.price)} и получает ${a.bottles.length > 1 ? `${a.bottles.length} бутылки без этикеток` : 'бутылку без этикетки'}.`)
        return
      }
      case 'bottle': {
        const h = needHero()
        // ns — все бутылки находки; n и qty — кнопки из сохранений до 2026-10-20
        const ns = a.ns ?? Array<number>(a.qty ?? 1).fill(a.n ?? 0)
        for (const n of ns) s.giveItem(h.uid, 'bottle', String(n), 1, false)
        this.say(room, ns.length > 1 ? `${h.name} забирает ${ns.length} ${plural(ns.length, 'бутылку', 'бутылки', 'бутылок')} без этикеток.` : `${h.name} забирает бутылку без этикетки.`)
        return
      }
      case 'artifact': {
        const h = needHero()
        const n = s.findArtifact(h.uid)
        this.say(room, `${h.name} находит артефакт: ${n ? idx.artifact(n).name : '—'}. Все получают 500 очков опыта.`)
        return
      }
      case 'scroll': {
        const h = needHero()
        s.giveScroll(h.uid, a.caster, a.level)
        this.say(room, `${h.name} получает свиток.`)
        return
      }
      case 'rest':
        s.restAll(1)
        this.say(room, `Партия отдыхает сутки. День ${room.state.day}.`)
        return
      case 'next': {
        const loc = room.state.locationId ? idx.locationById.get(room.state.locationId) : null
        if (!loc) {
          const hold = this.roadHold(room)
          if (hold) { this.say(room, `${hold} Встреча в пути не отпускает партию, пока не разыграна.`); return }
          const node = room.world?.nodes.find((x) => x.id === room.state.worldNodeId)
          const goal = room.world?.nodes.find((x) => x.id === room.state.journey)
          const cells = goal && room.world && node ? shortestRoute(room.world, node.id, goal.id)?.days ?? 0 : 0
          const offers: Offer[] = [
            ...(goal ? [{ label: `🧭 Продолжить путь: ${goal.name} (${cellsWord(cells)})`, action: { t: 'travel', to: goal.id } as ScriptAction }] : []),
            ...(node?.locationId && !room.state.ruined?.includes(node.locationId) ? [{ label: `🚪 Войти: ${node.name}`, action: { t: 'enter' } as ScriptAction }] : []),
          ]
          this.say(room, `Куда дальше? ${goal ? `Вы шли в «${goal.name}» — ещё ${cellsWord(cells)}. ` : ''}Выберите путь на карте или напишите, куда идти: «идём в …».`, offers)
          return
        }
        const visited = new Set(room.state.visited[loc.id] ?? [])
        const left = loc.paragraphs.map((p) => p.n).filter((x) => !visited.has(x))
        // по размеченному плану непройденные номера не называем: партия видит только выходы оттуда, где стоит
        const views = exitsView(room)
        if (views.length) this.say(room, `Куда дальше? ${describeExits(views)}${left.length ? '' : ' Все помещения пройдены — можно покинуть локацию.'}`, [...(secretHere(room) ? [SEARCH_OFFER] : []), ...exitOffers(views), LEAVE_OFFER])
        else this.say(room, left.length ? `Куда дальше? Не пройдены: ${ranges(left)}. Назовите номер помещения на плане.` : 'Все помещения пройдены — можно покинуть локацию и выбрать путь на карте.', [LEAVE_OFFER])
        return
      }
      case 'room':
        if (room.state.locationId) this.presentParagraph(room, room.state.locationId, a.n, playerId)
        else this.say(room, 'Партия не в локации: войдите в неё с карты.')
        return
      case 'search': {
        // стр. 15–16: вор или маг находят потайную дверь без труда; без них — проверка удачи героя (ХАУСРУЛ)
        const r = s.searchRoom(hero?.uid)
        const views = exitsView(room)
        if (r.found.length) this.say(room, `${r.by} находит потайную дверь. ${describeExits(views)}`, exitOffers(views))
        else this.say(room, 'Стены осмотрены: ничего необычного.', views.length ? exitOffers(views) : [])
        return
      }
      case 'check': {
        const h = needHero()
        const r = s.luckCheck(h.uid, a.target)
        this.say(room, `${h.name} испытывает удачу (${a.target}): к18 = ${r.roll}${r.luck ? ` + ${r.luck}` : ''} — ${r.ok ? 'удача!' : 'неудача.'} Что это значит, решите по смыслу.`)
        return
      }
      case 'die': {
        const r = s.rollDie(a.sides, 'Решение стола')
        this.say(room, `Кубик к${a.sides}: выпало ${r}.`)
        return
      }
      case 'decide':
        this.say(room, `Стол решает: ${a.yes ? 'да' : 'нет'} (${room.players.get(playerId)?.name ?? 'игрок'}).`)
        return
      case 'look':
        this.look(room, playerId)
        return
      case 'leave': {
        const loc = room.state.locationId ? idx.locationById.get(room.state.locationId) : null
        if (!loc) throw new GameError('Партия не в локации')
        if (this.fighting(room)) throw new GameError('Сначала закончите бой')
        s.leaveLocation()
        room.script = { ...room.script, locationId: null, n: null, scene: undefined }
        this.say(room, `Партия покидает локацию «${loc.name}». Куда дальше? Выберите путь на карте или напишите, куда идти: «идём в …».`)
        return
      }
      case 'enter': {
        const node = room.world?.nodes.find((x) => x.id === room.state.worldNodeId)
        if (room.state.locationId) throw new GameError('Партия уже в локации')
        if (!node?.locationId) throw new GameError('Здесь некуда войти: партия на дороге')
        if (room.state.pendingRoad.length) throw new GameError(`Сначала разыграйте встречу в пути: ${room.state.pendingRoad.map((x) => `§ ${x}`).join(', ')}`)
        const hold = this.roadHold(room)
        if (hold) throw new GameError(hold)
        s.enterLocation(node.locationId)
        this.onEnter(room)
        return
      }
      case 'travel': {
        if (room.state.locationId) throw new GameError('Сначала покиньте локацию')
        if (room.state.pendingRoad.length) throw new GameError(`Сначала разыграйте встречу в пути: ${room.state.pendingRoad.map((x) => `§ ${x}`).join(', ')}`)
        const hold = this.roadHold(room)
        if (hold) throw new GameError(hold)
        const before = { worldNodeId: room.state.worldNodeId, pendingRoad: [...room.state.pendingRoad] }
        s.travelTo(a.to)
        const ev = travelEvent(room, before)
        if (ev) this.onTravel(room, ev)
        else this.say(room, 'Партия уже здесь.')
        return
      }
      case 'where':
        this.say(room, this.whereReply(room))
        return
    }
  }
}
