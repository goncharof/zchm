/**
 * Как сценарный ведущий понимает свободные реплики: слова-намерения, не привязанные к кнопкам книги (приветствие,
 * помощь, «осмотреться», «выходим из города», «идём в Северный Форт», отдых, лавка), и ответы на вопросы из состояния
 * игры (монеты, жизни, уровни, вещи, лавка и трактир, монстры по Бестиарию).
 * Здесь только разбор текста и сборка ответа — без сети и без изменения игры: действия выполняет ScriptedGm (script.ts).
 */
import { idx } from '@/data'
import type { GameState, Hero } from '@/engine/model'
import type { WorldMap, WorldNode } from '@/types'
import { xpToNext } from '@/engine/combat'
import { entryName } from '@/engine/inventory'
import { REST_COST_PER_DAY, REST_LIVES_PER_DAY, REST_MANA_PER_DAY } from '@/engine/rules'
import { coinsWord, plural } from '@/engine/words'
import { SERVICES, knownNodes, shortestRoute } from '@/engine/world'

// ---------- основы слов ----------
/** Служебные слова реплики, которые ничего не значат при сравнении с подписью кнопки */
const STOP = new Set(['и', 'в', 'во', 'на', 'с', 'со', 'мы', 'я', 'к', 'ко', 'по', 'за', 'не', 'да', 'нет', 'его', 'их', 'ее', 'её', 'он', 'она', 'они', 'это', 'этот', 'эту', 'что', 'как', 'у', 'о', 'об', 'от', 'до', 'из', 'же', 'бы', 'ли', 'то', 'а', 'но', 'ну', 'вы', 'нас', 'нам', 'ему', 'ей', 'им', 'все', 'всё', 'тут', 'там', 'здесь', 'давай', 'давайте', 'хотим', 'хочу', 'пусть', 'если', 'сам', 'сами', 'свой', 'свою', 'герой', 'герои', 'партия', 'команда', 'ладно', 'ок', 'окей', 'хорошо', 'итак', 'тогда', 'ага', 'угу', 'хм', 'сначала', 'ещё', 'еще', 'тоже'])
const ENDINGS = /(иями|ями|ами|ием|ого|его|ому|ему|ыми|ими|ешь|ете|ите|ают|яют|ует|уют|ать|ять|ить|еть|ала|яла|ила|ела|ись|ось|ие|ые|ой|ей|ий|ый|ая|яя|ое|ее|ую|юю|ом|ем|ам|ям|ах|ях|ов|ев|ью|ия|ть|ся|сь|а|я|у|ю|ы|и|е|о|й|ь)$/

/** Основы слов реплики или подписи: строчные, без «ё», без служебных слов, с отрезанным окончанием (грубо, но для
 *  сравнения «освобождаем пленника» с «Если вы его освобождаете» хватает); числа остаются как есть */
export function stems(text: string): string[] {
  return text.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9]+/).filter((w) => w && !STOP.has(w)).map((w) => {
    if (/^\d+$/.test(w) || w.length < 4) return w
    const s = w.replace(ENDINGS, '')
    return s.length >= 3 ? s : w
  })
}
export const sameStem = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)))

// ---------- слова-намерения ----------
const W = '(^|[^а-яё])'
const E = '(?![а-яё])'
/** Реплика без действия и без вопроса: ведущий молчит, а не зовёт «решать за столом» */
export const SMALLTALK = /^(?:ок(?:ей)?|ok|ага|угу|ясно|понял[аи]?|понятно|спасибо|спс|благодарю|хорошо|отлично|класс|круто|супер|здорово|лады|ха(?:-?ха)+|хе(?:-?хе)+|лол|ого|ух ты|эх|жаль|блин|упс|ой|ничего себе|вот это да|ура)[\s.!…)]*$/i
export const HELLO = /^\s*(?:привет\S*|здравствуй\S*|здрасьте|добрый (?:день|вечер)|доброе утро|доброй ночи|хай|салют)(?![а-яё])/i
export const HELP = new RegExp(`${W}(?:помощь|помоги\\S*|подскажи\\S*|хелп|help|справка|правила|команды)${E}|как (?:тут |здесь |с тобой )?играть|что (?:ты )?умеешь|что (?:я |мы )?мо(?:гу|жем)|что (?:нам |мне )?(?:теперь |дальше )?делать|с чего нача|как (?:к тебе|с тобой)|^\\s*(?:начинаем|начн[её]м|начать|начали|старт|стартуем)[\\s.!]*$`, 'i')
/** «Осматриваем стену», «ищем потайную дверь», «простукиваем стены» — поиск потайной двери (раньше, чем «осмотреться») */
export const SEARCH = /(?:осм[ао]тр|обыск|обыщ|ищем|ищу|поищ|изуча|исследу|провер|ощуп|прощуп)\S*\s+(?:\S+\s+){0,2}(?:стен|кладк|потайн|тайн)|потайн\S*\s+двер|тайн\S*\s+(?:двер|ход|проход)|простук/i
/** «Осмотреться»: сцена заново. «осм[ао]тр» — и «осмотримся», и «осматриваемся» */
export const LOOK = /осм[ао]тр|рассм[ао]тр|огляд|смотр|обыск|обыщ|ищем|ищу|поищ|разгляд|изуча|исследу|глянем|взглян/i
/** Вопрос о том, что перед партией, — та же сцена заново */
export const LOOK_QUESTION = /что (?:мы |я |тут |здесь |там )*(?:вид|наблюда)|что (?:здесь|тут|вокруг|перед нами|впереди)(?![а-яё])|что (?:это )?за (?:место|комнат|помещени|зал|дом)|опиши|как (?:тут|здесь|оно) выгляд|где это мы/i
/** Покинуть локацию: «выходим из города», «уходим отсюда», «на карту» (без «из …» — это «идём дальше») */
export const LEAVE = new RegExp(`(?:выход|выйд|уход|уйд|ухож|покида|покин|убира|сматыва)\\S*(?:\\s+\\S+){0,2}\\s+(?:из|отсюда|наружу|прочь)${E}|${W}(?:наружу|на карту|к карте|прочь отсюда|вон отсюда)${E}|покида[ею]м?${E}|покинуть|покинем`, 'i')
/** Войти в локацию, у которой партия стоит на карте */
export const ENTER = new RegExp(`${W}(?:вход\\S*|войд\\S*|захо\\S*|зайд\\S*|заезжа\\S*|въезжа\\S*|внутрь)${E}`, 'i')
/** «Идём дальше» без названного выхода: ведущий называет выходы */
export const ONWARD = new RegExp(`${W}(?:дальше|ид[её]м|иду|пошли|пойд[её]м|пойду|двигаемся|двигаем|двинули|погнали|айда|го|гоу|проходим|пройд[её]м|обходим|обойд[её]м|мимо|продолжа\\S*|впер[её]д|уходим|выходим|шагаем|топаем)${E}`, 'i')
export const TRAVEL = new RegExp(`${W}(?:ид[её]м|иду|пойд[её]м|едем|еду|поехали|поедем|отправля\\S*|направля\\S*|двига\\S*|держим путь|скачем|летим|в путь|путь|веди\\S*)${E}`, 'i')
export const REST = new RegExp(`отдых|отдохн|ночлег|сним\\S* комнат|${W}(?:спим|спать|поспа\\S*|выспа\\S*|ночу\\S*|ночев\\S*|переноч\\S*|заноч\\S*|привал\\S*|трактир(?!щи)\\S*|таверн\\S*|постоял\\S*)`, 'i')
/** «Куда можно пойти», «что поблизости», «покажи карту», «какие тут выходы»: на карте — известные места, в локации — выходы */
export const ROUTES = /куда (?:тут |здесь |отсюда )?(?:можно|нам|мне|мы можем|ведут|ведет)|что (?:есть )?(?:поблизости|рядом|неподалеку|в округе)|какие (?:тут |здесь |есть )*(?:дороги|места|пути|выходы|двери|проходы|города)|покажи\S* (?:карт|дорог|выход)|^\s*карт[ау]\s*[?!.]*$|в (?:путь|дорогу)\s*[?!.]*$/i
/** «Подождём», «ждём»: время в книге идёт только с дорогой и отдыхом */
export const WAIT = /(?:^|[^а-я])(?:подожд\S*|жд[её]м\S*|жду|выжид\S*|постоим|посидим)(?![а-я])/i
/** «Отступаем», «убегаем» вне боя: назад по плану или прочь из локации */
export const RETREAT = /(?:^|[^а-я])(?:отступа\S*|отступим|отойд[её]м|убега\S*|убежим|бежим|драпа\S*|ретиру\S*|сматыва\S*|валим отсюда|уносим ноги)(?![а-я])/i
/** Ответ без дела: «да», «нет», «ладно, давай», «соглашаемся», «отказываемся» — на что, решают варианты сцены */
export const YESNO = /^\s*(?:да|нет|неа|не|ладно|давай|конечно|согла\S+|отказыва\S+|откаж\S+|не будем|не надо|не хотим|не стоит)(?:[\s,]+(?:давай|ладно|конечно|уж|пожалуй|да|нет))*[\s.!]*$/i
export const SHOP = /лавк|магазин|торгов|рынок|базар|(?:^|[^а-я])(?:куп|покуп|закуп)|продать|прода[её]м/i
export const HEAL = /леч|исцел|перевяз/i

// ---------- помощь ----------
export const HELP_TEXT = [
  'Я веду игру по Книге Жизни: читаю сцены, бросаю кости и слежу за правилами. Задача партии — добраться до цитадели Чёрного мага и расправиться с ним; до того стоит набраться опыта и артефактов.',
  'Пишите, что делают герои: «осматриваемся», «идём налево», «в дверь башни», «деремся», «берём монеты», «выходим из города», «идём в Северный Форт». Номер помещения открывает его, кнопки под сценой — варианты книги.',
  'Спросить можно: «где мы», «кто здесь», «сколько у нас денег», «как герои», «что у нас есть», «где лавка», «кто такой гнолл».',
  'В бою ходы тоже пишут словами: «стреляю в гнолла», «сходимся вплотную», «бьём», «колдую магическую стрелу», «лечу Конана», «читаю свиток», «пью бутылку», «бежим», «завершаем бой» — или делают на экране «Бой».',
  'Чего в книге нет, решает стол: проверка удачи, кубик, «да» или «нет».',
].join('\n')

// ---------- ответы из состояния игры ----------
const alive = (heroes: Hero[]) => heroes.filter((h) => !h.status.dead)
const CLASS_NAME = (h: Hero) => idx.cls(h.classId).name.toLowerCase()

function heroMarks(h: Hero): string {
  const s = h.status
  const out = [s.dead ? 'погиб' : '', s.unconscious ? 'без сознания' : '', s.petrified ? 'окаменел' : '', s.paralysis ? 'парализован' : '', s.poison ? 'отравлен' : '', s.cursed ? 'проклят' : '', s.charmed ? 'очарован' : ''].filter(Boolean)
  return out.length ? ` (${out.join(', ')})` : ''
}

export function moneyReply(heroes: Hero[]): string {
  const live = alive(heroes)
  if (!live.length) return 'В партии нет живых героев.'
  const total = live.reduce((a, h) => a + h.money, 0)
  return `У партии ${coinsWord(total)}: ${live.map((h) => `${h.name} — ${h.money}`).join(', ')}.`
}

export function vitalsReply(heroes: Hero[]): string {
  if (!heroes.length) return 'Партия ещё не собрана.'
  return heroes.map((h) => `${h.name}: жизни ${h.lives}/${h.maxLives}${h.maxMana ? `, мана ${h.mana}/${h.maxMana}` : ''}${heroMarks(h)}`).join('. ') + '.'
}

export function levelsReply(heroes: Hero[]): string {
  if (!heroes.length) return 'Партия ещё не собрана.'
  return heroes.map((h) => {
    const left = xpToNext(h, idx)
    return `${h.name} — ${CLASS_NAME(h)}, ${h.level} уровень, опыт ${h.xp}${left === null ? '' : ` (до следующего уровня ${left})`}`
  }).join('. ') + '.'
}

export function bagReply(heroes: Hero[]): string {
  const live = alive(heroes)
  if (!live.length) return 'В партии нет живых героев.'
  return live.map((h) => {
    const worn = new Set(Object.values(h.equipment))
    const name = (e: Hero['inventory'][number]) => `${entryName(e, idx)}${e.qty > 1 ? ` ×${e.qty}` : ''}`
    const on = h.inventory.filter((e) => worn.has(e.uid)).map(name)
    const bag = h.inventory.filter((e) => !worn.has(e.uid)).map(name)
    return `${h.name}: ${on.length ? `надето — ${on.join(', ')}` : 'ничего не надето'}; ${bag.length ? `в мешке — ${bag.join(', ')}` : 'мешок пуст'}`
  }).join('. ') + '.'
}

const SERVICE_NAME = { shop: 'лавка', tavern: 'трактир' } as const
export const REST_TERMS = `${coinsWord(REST_COST_PER_DAY)} с героя за сутки, +${REST_LIVES_PER_DAY} жизней и +${REST_MANA_PER_DAY} маны`

/** Есть ли здесь лавка и трактир; если нет — в каких известных партии местах они есть (неразведанное не называем) */
export function servicesReply(state: GameState, world: WorldMap | null): string {
  const here = state.locationId ?? world?.nodes.find((n) => n.id === state.worldNodeId)?.locationId ?? null
  const loc = here ? idx.locationById.get(here) : null
  const list = here ? SERVICES[here] ?? [] : []
  if (loc && list.length) {
    const what = list.map((s) => SERVICE_NAME[s]).join(' и ')
    const inside = state.locationId === here
    return `В локации «${loc.name}» ${list.length > 1 ? 'есть' : 'есть только'} ${what}${inside ? ': кнопка «Лавка» на экране локации' : ' — сначала войдите в неё'}.${list.includes('tavern') ? ` Отдых в трактире: ${REST_TERMS}.` : ''}`
  }
  const known = world ? knownNodes(world, state).known : new Set<string>()
  const places = (world?.nodes ?? []).filter((n) => n.locationId && known.has(n.id) && (SERVICES[n.locationId] ?? []).length)
  const where = places.length ? ` Из известных вам мест они есть в: ${places.map((n) => `${n.name} (${(SERVICES[n.locationId!] ?? []).map((s) => SERVICE_NAME[s]).join(', ')})`).join('; ')}.` : ''
  return `${loc ? `В локации «${loc.name}»` : 'Здесь'} нет ни лавки, ни трактира.${where}`
}

/** Монстр, названный в реплике: все слова его имени есть в реплике («серебряный дракон», а не просто «дракон») */
export function monsterNamed(text: string): string | null {
  const ts = stems(text)
  let best: { id: string; n: number } | null = null
  for (const m of idx.monsterById.values()) {
    if (m.special) continue
    const ns = stems(m.name)
    if (ns.length && ns.every((n) => ts.some((t) => sameStem(t, n))) && (!best || ns.length > best.n)) best = { id: m.id, n: ns.length }
  }
  return best?.id ?? null
}

/** Что партия вправе знать о монстре до боя: уровень и защита (Инструкция, стр. 18) и описание из Бестиария — дословно */
export function monsterReply(id: string): string {
  const m = idx.monster(id)
  const text = (m.description ?? '').trim().split(/(?<=[.!?…])\s+/).slice(0, 2).join(' ')
  return `${m.name}: ${m.level ?? '—'} уровень, защита ${m.defense ?? '—'}.${text ? ` По Бестиарию: «${text}»` : ''} Вся статья — в разделе «Бестиарий».`
}

export interface SceneView {
  /** видимые противники сцены или идущего боя */
  foes: { id: string; count: number }[]
  /** персонажи книги в сцене (имена) */
  npcs: string[]
  /** идёт бой */
  fighting: boolean
}

export function whoReply(scene: SceneView | null): string {
  if (!scene) return 'Партия не в помещении: вокруг никого.'
  const foes = scene.foes.map((f) => { const m = idx.monster(f.id); return `${m.name}${f.count > 1 ? ` ×${f.count}` : ''} (${m.level ?? '—'} ур., защита ${m.defense ?? '—'})` })
  const parts = [foes.length ? `${scene.fighting ? 'В бою против вас' : 'Перед вами'}: ${foes.join(', ')}.` : '', scene.npcs.length ? `Здесь же: ${scene.npcs.join(', ')}.` : ''].filter(Boolean)
  return parts.length ? parts.join(' ') : 'Никого не видно.'
}

/** Ответ на вопрос из состояния игры; null — вопрос не про это (ведущий поищет ответ в тексте сцены) */
export function stateAnswer(text: string, state: GameState, world: WorldMap | null, scene: SceneView | null): string | null {
  const t = text.toLowerCase().replace(/ё/g, 'е')
  // «кто такой гнолл», «что за василиск» — сначала названный монстр
  const about = /кто так|что за|что такое|что это за|расскажи|знаем о|знаешь о|опасен ли|силен ли|насколько/.test(t) ? monsterNamed(t) : null
  if (about) return monsterReply(about)
  if (/денег|деньг|монет|золот|кошел|казн/.test(t)) return moneyReply(state.heroes)
  if (/какой.{0,12}день|день какой|сколько.{0,12}(?:дней|дня|суток)|какое.{0,8}число/.test(t)) return `Идёт день ${state.day}.`
  if (/уров|опыт/.test(t)) return levelsReply(state.heroes)
  if (/инвентар|снаряжени|вооруж|оружи|доспех|мешк|сумк|рюкзак|вещ|что (?:у нас|у меня) (?:есть|с собой)|что (?:мы )?нес[её]м/.test(t)) return bagReply(state.heroes)
  if (/лавк|магазин|торгов|рынок|базар|купить|продать|трактир|таверн|отдохнуть|переночевать|поспать|ночлег/.test(t)) return servicesReply(state, world)
  // жизни противника игрокам не называют (стр. 18: только уровень и защита)
  if (/жизн|здоров/.test(t) && (monsterNamed(t) || /у (?:него|нее|них|врага|врагов|монстр|противник)/.test(t))) return `Сколько жизней у противника, ведущий не говорит: игрокам известны только уровень и защита (Инструкция, стр. 18). ${whoReply(scene)}`
  if (/жизн|здоров|ранен|раны|мана|маны|состояни|как (?:мы|герои|партия|наши|дела|себя|ребята)|все ли живы|кто жив/.test(t)) return vitalsReply(state.heroes)
  if (/кто (?:у нас )?в (?:парти|отряд|команд)|состав (?:парти|отряд|команд)|какие (?:у нас )?герои|кто (?:мы|с нами|наши герои)(?![а-я])/.test(t)) return levelsReply(state.heroes)
  if (/^\s*кто(?![а-я])|кого (?:мы )?вид|враг|монстр|противник|чудовищ|есть ли (?:здесь |тут )?кто|опасно/.test(t)) return whoReply(scene)
  return null
}

// ---------- карта мира ----------
export interface PlaceMatch { node: WorldNode; cells: number }

/** Место на карте, названное в реплике: «идём в Северный Форт», «к назгулам», «в форт». Подходит место, у которого в
 *  реплике есть все слова названия или хотя бы слово, которого нет в названиях других мест («форт», «упокоище»).
 *  Неразведанные места партия назвать не может: их как бы нет. found — подходящие известные места, known — все известные */
export function placesNamed(text: string, state: GameState, world: WorldMap): { found: PlaceMatch[]; known: WorldNode[] } {
  const places = world.nodes.filter((n) => n.locationId)
  const visible = knownNodes(world, state).known
  const known = places.filter((n) => visible.has(n.id))
  const ts = stems(text)
  const names = new Map(places.map((n) => [n.id, stems(n.name)]))
  const uses = (s: string) => [...names.values()].filter((ns) => ns.some((x) => sameStem(x, s))).length
  const scored = known.map((node) => {
    const ns = names.get(node.id)!
    const hit = ns.filter((n) => ts.some((t) => sameStem(t, n)))
    // слово, которого нет у других мест, должно быть сказано целиком: «в форт», «к назгулам», но не «на север» вместо
    // «Северный Форт» — сторона света места не называет
    return { node, full: hit.length === ns.length, own: hit.some((h) => uses(h) === 1 && ts.some((t) => t.startsWith(h))) }
  }).filter((x) => x.full || x.own)
  const best = scored.some((x) => x.full) ? scored.filter((x) => x.full) : scored
  const from = state.worldNodeId
  return { found: best.map((x) => ({ node: x.node, cells: from ? shortestRoute(world, from, x.node.id)?.days ?? 0 : 0 })), known }
}

export const cellsWord = (n: number) => `${n} ${plural(n, 'клетка', 'клетки', 'клеток')}`

/** Места карты (и неразведанные), названные в реплике: чтобы на вопрос о месте, которого партия ещё не видела, ответить
 *  «на вашей карте его пока нет», а не молчать */
export function placesMentioned(text: string, world: WorldMap): WorldNode[] {
  const ts = stems(text)
  return world.nodes.filter((n) => n.locationId).filter((n) => { const ns = stems(n.name); return ns.length > 0 && ns.every((x) => ts.some((t) => sameStem(t, x))) })
}

/** Что партия знает о карте: где стоит и до каких известных мест сколько клеток (клетка — день пути пешком) */
export function mapReply(state: GameState, world: WorldMap): { text: string; places: PlaceMatch[] } {
  const visible = knownNodes(world, state).known
  const here = world.nodes.find((n) => n.id === state.worldNodeId)
  const places = world.nodes.filter((n) => n.locationId && visible.has(n.id) && n.id !== state.worldNodeId)
    .map((node) => ({ node, cells: state.worldNodeId ? shortestRoute(world, state.worldNodeId, node.id)?.days ?? 0 : 0 }))
    .sort((a, b) => a.cells - b.cells)
  const list = places.length ? `Известные места: ${places.map((p) => `${p.node.name} — ${cellsWord(p.cells)}`).join('; ')}.` : 'Других мест на вашей карте пока нет.'
  return { text: `Партия на карте: ${here?.name ?? '—'}, день ${state.day}. ${list} Клетка — день пути пешком; что дальше — карта откроет по дороге. Напишите «идём в …» или выберите путь на экране «Карта».`, places }
}
