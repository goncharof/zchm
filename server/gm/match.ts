/**
 * Как сценарный ведущий понимает реплику: слова направления («идём направо»), слова-намерения по виду кнопки
 * («деремся» → бой), вопросы, разбор реплики на действия, номер помещения. Общие слова разговора — server/gm/talk.ts.
 */
import { type ExitView, type Rel } from '@/engine/plans'
import type { ScriptAction } from '../rooms'
import { sameStem, stems } from './talk'

/** Кнопки не из книги: выходы, «куда идти», «решение стола». В реплике они сверяются после вариантов книги */
export const GENERIC = new Set<ScriptAction['t']>(['room', 'next', 'check', 'die', 'decide', 'look', 'where', 'leave', 'enter', 'travel', 'search'])

/** «Идём направо», «в дверь налево», «вперёд»: слова направления → стороны, с которых начинать поиск выхода */
export const WAY_WORDS: [RegExp, Rel[]][] = [
  [/(^|[^а-яё])(вперёд|вперед|прямо)(?![а-яё])/i, ['F', 'FR', 'FL']],
  [/(^|[^а-яё])(направо|вправо|справа)(?![а-яё])/i, ['R', 'FR', 'BR']],
  [/(^|[^а-яё])(налево|влево|слева)(?![а-яё])/i, ['L', 'FL', 'BL']],
  [/(^|[^а-яё])(назад|обратно)(?![а-яё])/i, ['B', 'BR', 'BL']],
  [/(^|[^а-яё])(наверх|вверх|поднима\S*|подним\S*)(?![а-яё])/i, ['U']],
  [/(^|[^а-яё])(вниз|спуска\S*|спустим\S*)(?![а-яё])/i, ['D']],
]
export const WAY_VERB = /(^|[^а-яё])(ид[её]м|иду|пойд[её]м|пойду|зайд[её]м|заходим|входим|войд[её]м|сворачиваем|поворачиваем|шагаем|лезем|проходим|пройд[её]м)(?![а-яё])/i
/** Куда ведёт реплика по плану: один выход, несколько на выбор, «туда прохода нет»; null — реплика не про дорогу.
 *  strong — в реплике названо направление (такую реплику не отдаём словарю намерений) */
export function wayTarget(views: ExitView[], text: string): { strong: boolean; found: ExitView[] } | null {
  if (!views.length) return null
  const rels = WAY_WORDS.filter(([re]) => re.test(text)).map(([, r]) => r)
  // существительное из подписи выхода: «двер», «площад», «переул» — по первым буквам слова
  const lower = text.toLowerCase()
  const named = views.filter((v) => v.what.split(' ').some((w) => w.length > 3 && !/^(перв|втор|трет|четв|пят|шест)/.test(w) && lower.includes(w.slice(0, Math.max(4, w.length - 2)))))
  // «идём», «заходим» без направления: выход один — в него; несколько — пусть скажет словарь намерений («куда дальше»)
  if (!rels.length && !named.length) return views.length === 1 && WAY_VERB.test(text) ? { strong: false, found: views } : null
  if (!rels.length && !WAY_VERB.test(text)) return null
  let found = named.length ? named : views
  if (rels.length) {
    const wanted = rels.flat()
    const exact = found.filter((v) => rels.some((r) => r[0] === v.rel))
    found = exact.length ? exact : found.filter((v) => wanted.includes(v.rel))
  }
  return { strong: rels.length > 0, found }
}

/** «Берём», «забираем», «поднимаем» */
export const TAKE = /бер[её]м|взять|забир|забра|забер|подбир|подним|хвата|бер[иу]/
/** Слова реплики, по которым угадывается вид кнопки, когда подпись сформулирована иначе («деремся» → «⚔ Бой») */
export const INTENT: [RegExp, ScriptAction['t'][]][] = [
  [/дальш|ид[её]м|пошли|уход|выход|продолж|покида|дальн/, ['next']],
  [/отдых|спим|спать|ночу|ночев|переноч|трактир/, ['rest']],
  [/бой|дер[её]мся|бь[её]м|напад|атак|сража|руби|убив|убь[её]м|убить|драться|дра[кч]/, ['fight', 'duel']],
  [/удач|испыта|пробу|попроб|рискн/, ['luck', 'check']],
  [/кост|сыгра|игра/, ['game']],
  [TAKE, ['coins', 'bottle', 'artifact', 'item', 'scroll']],
  [/монет|деньг|золот/, ['coins']],
  [/бутыл|флакон|зель/, ['bottle', 'buy']],
  [/артефакт/, ['artifact']],
  [/свит/, ['scroll']],
  [/куп|покуп/, ['buy']],
  [/плат|заплат|отда[её]м|отдать|да[её]м\s+(?:ему|ей|им)/, ['pay']],
  [/отмыч|ключ|открыва|вскрыва|взлам/, ['pass']],
  [/фонтан|пь[её]м|выпь|выпить|напить/, ['fountain']],
  [/маг[аеу]?\b|чёрн|черн/, ['duel']],
]

/** Какая из кнопок последнего сообщения ведущего подходит под реплику. Сравниваются основы слов реплики и подписи,
 *  сверх того — слова-намерения по виду действия. Одна лучшая — она; несколько равных — уточнение (список);
 *  ни одной — null */
/** Виды действий, на которые указывают слова реплики */
export const intentKinds = (text: string) => new Set(INTENT.flatMap(([re, ks]) => (re.test(text.toLowerCase().replace(/ё/g, 'е')) ? ks : [])))

export function matchChoice(text: string, choices: { id: string; label: string; action: ScriptAction }[]): { pick?: string; among?: string[] } | null {
  const ts = stems(text)
  if (!ts.length) return null
  const kinds = intentKinds(text)
  const scored = choices.map((c) => {
    const ls = stems(c.label.replace(/^[▸⚔🎲🗝⏪👁👍👎]\s*/u, ''))
    const overlap = ls.filter((l) => ts.some((t) => sameStem(t, l))).length
    const kind = kinds.has(c.action.t) ? 1 : 0
    // «Идти дальше» только по слову-намерению: его основа совпадает со многими репликами
    return { id: c.id, score: c.action.t === 'next' ? kind : overlap + kind }
  }).filter((x) => x.score > 0)
  if (!scored.length) return null
  const top = Math.max(...scored.map((x) => x.score))
  const best = scored.filter((x) => x.score === top)
  return best.length === 1 ? { pick: best[0].id } : { among: best.map((x) => x.id) }
}

/** Вопрос о положении партии: сводка вместо кнопок */
export const WHERE = /где (?:мы|партия|наход)|куда (?:дальше|идти|пойти|теперь)|что (?:дальше|теперь|осталось)|статус|сводк|что не пройден|какие помещения/i
/** Вопрос: знак вопроса или вопросительное слово в начале */
export const QUESTION = /\?\s*$|^\s*(?:что|кто|где|куда|как|почему|зачем|сколько|можно ли|есть ли|какой|какая|какие|какое|чем|откуда|правда ли)(?![а-яё])/i
export const QUESTION_WORDS = new Set(['что', 'кто', 'где', 'куда', 'как', 'почему', 'зачем', 'сколько', 'можно', 'есть', 'какой', 'какая', 'какие', 'какое', 'чем', 'откуда', 'правда', 'ли', 'это', 'такое', 'значит', 'видим', 'вид', 'тут', 'там'])

/** Реплика по действиям: «берём монеты и идём в 5», «не отдаём, деремся», «осмотримся, потом дальше» (не больше четырёх) */
export function clauses(text: string): string[] {
  return text.split(/\s*(?:[,;]|(?<![а-яё])(?:и|а|потом|затем|после этого|а потом)(?![а-яё]))\s*/i).map((x) => x.trim()).filter(Boolean).slice(0, 4)
}

/** Список номеров словами: «3, 5–9, 12» */
export function ranges(nums: number[]): string {
  const sorted = [...new Set(nums)].sort((a, b) => a - b)
  const out: string[] = []
  for (let i = 0; i < sorted.length; i++) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++
    out.push(j - i >= 2 ? `${sorted[i]}–${sorted[j]}` : j > i ? `${sorted[i]}, ${sorted[j]}` : String(sorted[i]))
    i = j
  }
  return out.join(', ')
}

export function roomNumber(text: string): number | null {
  const m = text.match(/(?:помещени\S*|комнат\S*|номер|№|параграф\S*|§)\s*(\d{1,3})/i) ?? text.trim().match(/^(?:(?:идём|идем|идти|иду|заходим|входим)\s+)?(?:в\s+)?(\d{1,3})\s*[.!]?$/i)
  return m ? Number(m[1]) : null
}
