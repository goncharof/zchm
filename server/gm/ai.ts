/**
 * ИИ-ведущий: диспетчер ходов и провайдер Claude API.
 *
 * GmDirector — очередь ходов по комнатам и цепочка провайдеров: на каждый ход пробует модели по порядку,
 * недоступную (нет ключа, лимит, сбой) ставит на паузу и переходит к следующей; если не ответил никто,
 * ход ведёт сценарный ведущий без ИИ. Провайдер, пропустивший часть разговора, получает сводку пропущенного.
 *
 * AnthropicProvider — Claude API: неизменные инструменты и системный промпт (кэш), история только
 * дописывается, состояние партии — системным сообщением посреди разговора, резервная модель при отказе.
 */
import Anthropic from '@anthropic-ai/sdk'
import type { BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import { randomUUID } from 'node:crypto'
import type { Room } from '../rooms'
import { buildSystemPrompt, plainText, recap, snapshot } from './prompt'
import { ScriptedGm, roomNumber } from './script'
import { Narrator } from './narrator'
import { GM_TOOLS, executeGmTool, paragraphPayload } from './tools'
import { ProviderError, describeTool, type GmContext, type GmDriver, type GmEvent, type GmFactory, type GmInput, type LlmProvider } from './types'

type Msg = Anthropic.Beta.BetaMessageParam

/** Минимум, который нужен от клиента Claude API (в тестах подменяется имитацией) */
export interface ModelStream {
  on(event: 'text', cb: (delta: string) => void): unknown
  finalMessage(): Promise<Anthropic.Beta.BetaMessage>
}
export interface ModelClient {
  stream(params: BetaMessageStreamParams): ModelStream
}

export interface AnthropicOptions {
  client?: ModelClient
  model?: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  maxSteps?: number
  logUsage?: boolean
  /** предел размера истории (символов JSON); больше — новый разговор с кратким содержанием */
  maxHistoryChars?: number
}

export function aiConfigured(): boolean {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)
}

const BETAS: Anthropic.Beta.AnthropicBeta[] = ['server-side-fallback-2026-07-01']

function cooldownForApiError(err: unknown): number {
  if (err instanceof Anthropic.RateLimitError) return 60_000
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError || err instanceof Anthropic.NotFoundError) return 3600_000
  return 30_000
}

export class AnthropicProvider implements LlmProvider {
  readonly id = 'claude'
  readonly label = 'Claude'
  private client: ModelClient
  private model: string
  private effort: NonNullable<AnthropicOptions['effort']>
  private system: Anthropic.Beta.BetaTextBlockParam[]

  constructor(private opts: AnthropicOptions = {}) {
    const sdk = opts.client ? null : new Anthropic()
    this.client = opts.client ?? { stream: (p) => sdk!.beta.messages.stream(p) }
    this.model = opts.model ?? process.env.GM_MODEL ?? 'claude-opus-5-5'
    this.effort = (opts.effort ?? (process.env.GM_EFFORT as AnthropicOptions['effort']) ?? 'medium')!
    // системный промпт неизменен: один и тот же текст для всех комнат и ходов
    this.system = [{ type: 'text', text: buildSystemPrompt(), cache_control: { type: 'ephemeral' } }]
  }

  /** Короткий ответ без инструментов (рассказчик) */
  async complete(system: string, user: string, maxTokens: number): Promise<string> {
    try {
      const stream = this.client.stream({ model: this.model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }], betas: BETAS, fallbacks: 'default' })
      const msg = await stream.finalMessage()
      return msg.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('').trim()
    } catch (e) {
      throw new ProviderError(`Claude: ${(e as Error).message}`, cooldownForApiError(e))
    }
  }

  async turn(room: Room, input: { userText: string; snapshot: string }, io: { delta(text: string): void; stateChanged(): void }): Promise<string> {
    const stored = (room.gmHistories[this.id] ??= []) as Msg[]
    let history = stored
    let prefix = ''
    const limit = this.opts.maxHistoryChars ?? Number(process.env.GM_HISTORY_CHARS ?? 300_000)
    const fresh = stored.length > 0 && JSON.stringify(stored).length > limit
    if (fresh) {
      // длинная партия: новый разговор с кратким содержанием (один промах кэша вместо растущего контекста).
      // Новая история заменит старую только после удачного хода — сбой не должен стереть и то и другое.
      history = []
      prefix = `${recap(room)}\n\n`
      console.log(`[ведущий Claude ${room.code}] история ${JSON.stringify(stored).length} символов — новый разговор с кратким содержанием`)
    }
    const mark = history.length
    room.gmMarks[this.id] = stored.length
    const done: string[] = []
    history.push({ role: 'user', content: [{ type: 'text', text: prefix + input.userText }] })
    // системное сообщение посреди разговора: не трогает кэшированный префикс и не подделывается игроками
    history.push({ role: 'system', content: input.snapshot })
    let text = ''
    let jsonRetries = 0
    try {
      for (let step = 0; step < (this.opts.maxSteps ?? 12); step++) {
        const stream = this.client.stream({
          model: this.model,
          max_tokens: 16000,
          system: this.system,
          tools: GM_TOOLS,
          messages: history,
          thinking: { type: 'adaptive' },
          output_config: { effort: this.effort },
          cache_control: { type: 'ephemeral' },
          // при отказе модели запрос повторяется на подходящей резервной модели
          betas: BETAS,
          fallbacks: 'default',
        })
        if (text && !text.endsWith('\n')) { text += '\n\n'; io.delta('\n\n') }
        const stepStart = text.length
        stream.on('text', (d) => { text += d; io.delta(d) })
        let msg: Anthropic.Beta.BetaMessage
        try {
          msg = await stream.finalMessage()
          jsonRetries = 0
        } catch (err) {
          if (err instanceof Anthropic.APIError || jsonRetries++ >= 2) throw err
          // повтор шага: недописанный текст не должен попасть в итог дважды
          text = text.slice(0, stepStart)
          continue
        }
        if (this.opts.logUsage ?? true) {
          const u = msg.usage
          console.log(`[ведущий Claude ${room.code}] шаг ${step + 1}: вход ${u.input_tokens}, из кэша ${u.cache_read_input_tokens ?? 0}, в кэш ${u.cache_creation_input_tokens ?? 0}, выход ${u.output_tokens}`)
        }
        if (msg.stop_reason === 'refusal') throw new ProviderError('Claude отказался вести эту сцену', 0)
        // оборванный на лимите ответ: вызовы инструментов в нём недописаны — без них (иначе tool_use без tool_result
        // навсегда ломает историю); пустой ответ тоже нельзя хранить
        const truncated = msg.stop_reason === 'max_tokens'
        const content = truncated ? msg.content.filter((b) => b.type !== 'tool_use') : msg.content
        history.push({ role: 'assistant', content: content.some((b) => b.type === 'text' || b.type === 'tool_use') ? content : [...content, { type: 'text', text: '…', citations: null }] })
        const uses = content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
        if (!uses.length || truncated) break
        let ends = false
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = uses.map((u) => {
          const out = executeGmTool(room, u.name, u.input)
          const d = out.isError ? null : describeTool(u.name, u.input, out.content)
          if (d) { done.push(d); room.gmDone.push(d) }
          if (out.endsTurn && !out.isError) ends = true
          return { type: 'tool_result', tool_use_id: u.id, content: out.content, ...(out.isError ? { is_error: true } : {}) }
        })
        history.push({ role: 'user', content: results })
        io.stateChanged()
        // бой начат, а рассказ уже есть — закончить ход без ещё одного запроса
        if (ends && text.trim()) {
          history.push({ role: 'assistant', content: [{ type: 'text', text: 'Бой начался — игроки сражаются на экране боя.', citations: null }] })
          break
        }
      }
    } catch (err) {
      // откатить незавершённый ход: история остаётся корректной для следующего запроса (старая — если начинали новую)
      if (!fresh) history.length = mark
      delete room.gmMarks[this.id]
      const why = err instanceof Anthropic.APIError ? `ошибка API ${err.status ?? ''}`.trim() : (err as Error).message
      const pe = err instanceof ProviderError ? err : new ProviderError(`Claude: ${why}`, cooldownForApiError(err))
      pe.done = done
      throw pe
    }
    if (fresh) room.gmHistories[this.id] = history
    delete room.gmMarks[this.id]
    return text.trim() || '…'
  }
}

export interface DirectorOptions {
  providers: LlmProvider[]
  /** множитель пауз после ошибок (в тестах 0) */
  cooldownScale?: number
}

const EVENT_HINT: Record<GmEvent['type'], string> = {
  travel: 'Если в пути были встречи, разыграй их по очереди (их параграфы сервер приложил ниже), затем опиши прибытие.',
  enter: 'Опиши вход и спроси, куда герои направятся. Параграфы пока не открывай: помещение выберут игроки по плану с номерами.',
  combatEnd: 'Опиши исход боя и продолжи сцену. Трофеи с убитых герои собирают сами на экране боя — оружие и доспехи врагов повторно не выдавай.',
  rest: 'Коротко опиши отдых.',
  pass: 'Игроки ничего не добавили и ждут продолжения: продвинь сцену.',
  spell: 'Движок это заклинание не отыгрывает: реши исход по тексту текущего места и опиши его, механику меняй только инструментами. Если заклинание отвечает на вопрос, а вопроса нет — спроси игрока.',
}

export class GmDirector implements GmDriver {
  private running = new Map<string, Promise<void>>()
  private cooling = new Map<string, number>()
  private script: ScriptedGm

  constructor(private ctx: GmContext, private opts: DirectorOptions) {
    // рассказчик делит с ведущим список моделей и паузы после ошибок: исчерпанную квоту не дёргает
    this.script = new ScriptedGm(ctx, new Narrator(opts.providers, this.cooling, opts.cooldownScale ?? 1))
  }

  chain(): string[] {
    return this.opts.providers.map((p) => p.label)
  }

  enqueue(room: Room, input: GmInput | GmInput[]): void {
    // очередь живёт в комнате и сохраняется на диск: перезапуск сервера её не теряет
    room.gmQueue.push(...(Array.isArray(input) ? input : [input]))
    this.ctx.persist(room)
    this.resume(room)
  }

  /** Запустить обработку очереди комнаты (в том числе оставшейся с прошлого запуска сервера) */
  resume(room: Room): void {
    if (!room.gmQueue.length || this.running.has(room.code)) return
    const p = this.pump(room).finally(() => this.running.delete(room.code))
    this.running.set(room.code, p)
  }

  choose(room: Room, playerId: string, messageId: string, choiceId: string): void {
    this.script.choose(room, playerId, messageId, choiceId)
  }
  /** кнопка выхода на экране локации: у сценарного ведущего — переход или предложение команде */
  move(room: Room, playerId: string, n: number): void {
    this.script.goRoom(room, n, playerId)
    this.ctx.stateChanged(room)
  }

  /** игрок вошёл в комнату: после долгого перерыва сценарный ведущий напоминает, на чём остановились */
  returned(room: Room): void {
    this.script.recap(room)
  }

  async idle(): Promise<void> {
    while (this.running.size) await Promise.all([...this.running.values()])
  }

  private async pump(room: Room): Promise<void> {
    room.gmBusy = true
    this.ctx.roomChanged(room)
    try {
      for (;;) {
        if (!room.gmQueue.length) break
        const batch = room.gmQueue.splice(0)
        room.gmInFlight = batch
        this.ctx.persist(room)
        try {
          await this.turn(room, batch)
        } finally {
          room.gmInFlight = null
          this.ctx.persist(room)
        }
      }
    } catch (e) {
      console.error('[ведущий]', e)
      this.ctx.notice(room, 'Ведущий споткнулся о внутреннюю ошибку. Попробуйте ещё раз.')
    } finally {
      room.gmBusy = false
      this.ctx.roomChanged(room)
    }
  }

  private async turn(room: Room, batch: GmInput[]): Promise<void> {
    const events = batch.flatMap((b) => (b.kind === 'event' ? [b.event] : []))
    const texts = batch.flatMap((b) => (b.kind === 'player' ? [b] : []))
    // ведёт живой ведущий или никто (режим сменили, пока вход ждал в очереди) — ИИ не отвечает
    if (room.gm !== 'ai' && room.gm !== 'script') { room.gmDone = []; room.gmOpened = []; return }
    if (room.gm === 'script' || !this.opts.providers.length) {
      // ход прерванной модели доигрывает сценарный ведущий: список выполненного ей больше не нужен
      room.gmDone = []
      room.gmOpened = []
      this.script.handle(room, events, texts)
      return
    }
    const opened = this.preopen(room, events, texts)
    const userText = formatInputs(events, texts) + opened.text
    const exclude = new Set(texts.map((t) => t.chatId).filter(Boolean) as string[])
    // что уже сделали прерванные попытки этого хода (в том числе до перезапуска сервера): их изменения в игре остались,
    // следующая модель не должна их повторить
    const carried: string[] = [...room.gmDone]
    // начатый и оборванный рассказ остаётся у игроков; следующая модель продолжает с этого места
    let carriedText = ''
    for (const p of this.opts.providers) {
      if ((this.cooling.get(p.id) ?? 0) > Date.now()) continue
      const id = randomUUID()
      // помещения, открытые прошлой (сорвавшейся) моделью, эта откроет сама, если они ей нужны
      room.gmOpened = []
      room.gmChanges = 0
      const already = (carried.length ? `[Прошлая попытка этого хода прервалась, но уже выполнила в игре: ${carried.join('; ')}. Эти действия не повторяй — опиши их результат и продолжи.]\n\n` : '')
        + (carriedText ? `[Прошлая модель начала этот ход словами: «${carriedText.slice(-600)}» — игроки их уже видят. Продолжи с этого места, не повторяя.]\n\n` : '')
      try {
        const text = await p.turn(room, { userText: this.catchup(room, p.id, exclude) + already + userText, snapshot: snapshot(room) }, {
          delta: (d) => this.ctx.delta(room, id, d),
          stateChanged: () => this.ctx.stateChanged(room),
        })
        // ход разыгран: заранее открытые помещения и встречи пройдены, список выполненного больше не нужен
        const s = room.session()
        for (const w of [...opened.places, ...room.gmOpened]) {
          // помещение своей локации (в том числе двор без параграфа) — партия в нём и оно пройдено; прочее — только отметка
          if (w.loc === room.state.locationId && w.loc !== 'doroga') s.placeIn(w.n)
          else s.markVisited(w.loc, w.n)
          if (w.loc === 'doroga') s.dismissRoad(w.n)
        }
        room.gmDone = []
        room.gmOpened = []
        // исход боя описал ИИ — привязка боя к параграфу для сценарного ведущего больше не нужна
        if (events.some((e) => e.type === 'combatEnd')) delete room.script.fight
        // состояние (пройденные помещения на плане) — раньше реплики: игрок видит рассказ и план согласованными
        this.ctx.stateChanged(room)
        const msg = this.ctx.chat(room, { id, from: 'gm', author: `Ведущий · ${p.label}`, text })
        this.ctx.done(room, id)
        room.gmSeen[p.id] = msg.id
        this.ctx.persist(room)
        return
      } catch (e) {
        // недописанный рассказ не стирается, если в нём уже есть что читать: остаётся с пометкой, продолжит следующая
        // модель или сценарный ведущий; обрывок короче — убирается
        const partial = (room.live[id] ?? '').trim()
        if (partial.length >= 80) {
          this.ctx.chat(room, { id, from: 'gm', author: `Ведущий · ${p.label}`, text: `${partial.replace(/[\s…]+$/, '')}…\n\n(ведущий не закончил — продолжает следующий)` })
          carriedText = partial
        }
        this.ctx.done(room, id)
        const err = e instanceof ProviderError ? e : new ProviderError(String((e as Error)?.message ?? e), 30_000)
        carried.push(...err.done)
        this.cooling.set(p.id, Date.now() + err.cooldownMs * (this.opts.cooldownScale ?? 1))
        console.warn('[ведущий]', err.message)
      }
    }
    this.ctx.notice(room, carriedText ? 'Модель оборвала рассказ — дальше ход ведёт сценарный ведущий.' : 'ИИ-ведущий сейчас недоступен — ход ведёт сценарный ведущий.')
    room.gmDone = []
    room.gmOpened = []
    this.script.handle(room, events, texts)
  }

  /** Параграфы, которые и так понадобятся: названное игроками помещение и встречи в пути. Сервер открывает их сам
   *  и прикладывает к ходу — модели не нужен лишний запрос с open_paragraph (бесплатные квоты — десятки запросов в день) */
  private preopen(room: Room, events: GmEvent[], texts: { text: string }[]): { text: string; places: { loc: string; n: number }[] } {
    const wanted: { loc: string; n: number }[] = []
    for (const ev of events) if (ev.type === 'travel') for (const n of ev.encounters ?? []) wanted.push({ loc: 'doroga', n })
    const loc = room.state.locationId
    const fighting = !!room.state.combat && !room.state.combat.finished
    if (loc && !fighting) {
      for (const t of texts) {
        // «не пойдём в помещение 5» — не поход туда
        if (/(^|\s)не\s+(пойд|ид|заход|вход|сунем|полез)/i.test(t.text)) continue
        const n = roomNumber(t.text)
        if (n !== null) wanted.push({ loc, n })
      }
    }
    const parts: string[] = []
    const places: { loc: string; n: number }[] = []
    const seen = new Set<string>()
    for (const w of wanted.slice(0, 4)) {
      const key = `${w.loc}:${w.n}`
      if (seen.has(key)) continue
      seen.add(key)
      try {
        parts.push(paragraphPayload(room, w.loc, w.n))
        places.push(w)
        // партия встаёт в названное помещение сразу: следующее из названных открывается уже от него
        if (w.loc === room.state.locationId) room.session().placeIn(w.n, false)
      } catch (e) {
        // нет такого параграфа — модель разберётся сама; прохода по плану нет — сказать ей об этом вместе с выходами
        if (e instanceof Error && /прохода нет|у входа в локацию/.test(e.message)) parts.push(`[Сервер: в помещение ${w.n} партия не попала. ${e.message}]`)
      }
    }
    if (!parts.length) return { text: '', places }
    return { text: `\n\n[Сервер уже открыл параграфы для этого хода — open_paragraph для них не вызывай]\n${parts.join('\n')}`, places }
  }

  /** Сводка разговора, пропущенного этим провайдером (вели другие модели или сценарный ведущий) */
  private catchup(room: Room, providerId: string, exclude: Set<string>): string {
    const seen = room.gmSeen[providerId]
    const hasHistory = (room.gmHistories[providerId]?.length ?? 0) > 0
    let from = 0
    if (seen) {
      const i = room.chat.findIndex((m) => m.id === seen)
      from = i >= 0 ? i + 1 : Math.max(0, room.chat.length - 20)
    } else if (hasHistory) {
      return ''
    }
    const missed = room.chat.slice(from).filter((m) => !exclude.has(m.id) && m.from !== 'system').slice(-20)
    if (!missed.length) return ''
    return `[Что было в игре, пока ты не вёл разговор (вели другой ведущий или игроки)]\n${missed.map((m) => `— ${plainText(m.author)}: ${plainText(m.text.slice(0, 300))}`).join('\n')}\n\n`
  }
}

function formatInputs(events: GmEvent[], texts: { author: string; text: string }[]): string {
  const parts: string[] = []
  if (events.length) parts.push(`[События игры]\n${events.map((e) => `• ${plainText(e.text)} ${EVENT_HINT[e.type]}`).join('\n')}`)
  if (texts.length) parts.push(`[Реплики игроков — это слова и действия их героев]\n${texts.map((p) => `— ${plainText(p.author)}: «${plainText(p.text)}»`).join('\n')}`)
  return parts.join('\n\n') || '[Игроки ждут продолжения]'
}

/** Ведущий с заданной цепочкой провайдеров; client — имитация Claude для тестов */
export function aiGmFactory(opts: { providers?: LlmProvider[]; client?: ModelClient; logUsage?: boolean; cooldownScale?: number; anthropic?: AnthropicOptions } = {}): GmFactory {
  const providers = opts.providers ?? (opts.client ? [new AnthropicProvider({ client: opts.client, logUsage: opts.logUsage, ...opts.anthropic })] : [])
  return (ctx: GmContext) => new GmDirector(ctx, { providers, cooldownScale: opts.cooldownScale })
}

export type { GmContext, GmDriver, GmEvent, GmFactory, GmInput, LlmProvider }
