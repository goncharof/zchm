<script setup lang="ts">
import { paragraphText } from '@/game/book'
import { allNodes, openNodes, paragraphTree, unresolved } from '@/game/tree'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { LogOut, Map as MapIcon, Maximize2, Minimize2, Search, Store, Swords, ShieldAlert } from 'lucide-vue-next'
import { idx } from '@/data'
import type { EncounterSpec } from '@/engine/combat'
import { SERVICES } from '@/engine/world'
import { useGameStore } from '@/stores/game'
import MonsterPicker from '@/components/MonsterPicker.vue'
import FinaleScroll from '@/components/FinaleScroll.vue'
import ParagraphActions from '@/components/ParagraphActions.vue'
import BookStages from '@/components/BookStages.vue'
import { reminders } from '@/game/referee'
import { REL_GO, SECRET_HINT, describeExits, isYard, lookAround, roomOf, secretsIn } from '@/engine/plans'
import { GameSession } from '@/game/session'
import GmChat from '@/components/GmChat.vue'
import HintTip from '@/components/HintTip.vue'
import { play } from '@/ui/sound'

const props = defineProps<{ id: string }>()
const store = useGameStore()
const route = useRoute()
const router = useRouter()
const loc = computed(() => idx.locationById.get(props.id))
const planSrc = computed(() => (loc.value?.plan ? `${import.meta.env.BASE_URL}${loc.value.plan}` : null))
const current = ref<number | null>(null)
const paragraph = computed(() => loc.value?.paragraphs.find((p) => p.n === current.value) ?? null)
// новая страница Книги — шелест (src/ui/sound.ts)
watch(current, (n) => { if (n !== null) play('page') })
const revealed = ref(false)
const fullText = ref(false)
const heroUid = ref(store.heroes.find((h) => !h.status.dead)?.uid ?? '')
const picker = ref(false)
const visited = computed(() => store.game?.visited[props.id] ?? [])
const services = computed(() => SERVICES[props.id] ?? [])
const gm = computed(() => store.game?.gmMode ?? false)
const activeHeroes = computed(() => store.heroes.filter((h) => !h.status.dead))
/** этапы параграфа (src/game/tree.ts): у параграфа без выбора — один этап */
const nodes = computed(() => (paragraph.value ? allNodes(paragraphTree(paragraph.value)) : []))
const staged = computed(() => nodes.value.length > 1)
/** партия не в этой локации: её вынесло наружу последствие книги («приходите в себя на поляне») или страницу открыли
 *  со стороны; gone — локации больше нет (затоплена, рухнула) */
const away = computed(() => props.id !== 'doroga' && !tools.value && !!store.game && store.game.locationId !== props.id)
const gone = computed(() => !!store.game?.ruined?.includes(props.id))
/** этап с фонтаном открыт (в Крепости короля назгулов из него пьют, только сказав стражу, зачем пришли) */
const fountainOpen = computed(() => !!paragraph.value && openNodes(paragraphTree(paragraph.value), `${props.id}:${paragraph.value.n}`, store.game?.claimed ?? []).some((n) => n.action === 'fountain'))
const isFinal = computed(() => props.id === 'zamok-chernogo-maga' && current.value === 13)
const lastFinal = ref('')
/** текст Книги Жизни скрыт: его читает ИИ-ведущий или живой ведущий */
const hideText = computed(() => store.aiGm || (store.online && !store.isGm))
/** ручные инструменты ведущего («Отметить пройденным», «Весь текст», правка жизней и монет): игрокам недоступны —
 *  книгу проходят сами, без обходов */
const tools = computed(() => store.gmTools)
/** читать можно там, где партия: в своей локации; глава «Дорога» — только выпавшие встречи в пути */
const here = computed(() => tools.value || props.id === 'doroga' || store.game?.locationId === props.id)
// в пути читают только встречу, которая случилась: она ждёт в state.pendingRoad, пока не разыграна
function canOpen(n: number): boolean {
  if (tools.value) return true
  if (!here.value) return false
  return props.id !== 'doroga' || !!store.game?.pendingRoad.includes(n)
}
/** план локации как граф помещений. ХАУСРУЛ: игроки идут из помещения в соседнее и видят только выходы оттуда, где
 *  стоят; ведущий с инструментами и локация без разметки плана — по номерам, как раньше */
const plan = computed(() => idx.planById.get(props.id) ?? null)
const walk = computed(() => !!plan.value && !tools.value && props.id !== 'doroga')
/** помещение, где стоит партия (null — у входа в локацию) */
const room = computed(() => (store.game?.locationId === props.id ? store.game.room ?? null : null))
const exits = computed(() => (walk.value && plan.value ? lookAround(plan.value, room.value, store.game?.heading, visited.value, store.game?.secrets) : []))
/** кто стоит на пути из этого помещения (docs/RULES.md, п. 26): пока бой с ними не выигран, вглубь не пройти */
const barred = computed(() => {
  if (!walk.value || !store.game || room.value == null) return ''
  return new GameSession(store.game, null).guardsHere().map((g) => `${idx.monster(g.id).name}${g.count > 1 ? ` ×${g.count}` : ''}`).join(', ')
})
/** в помещении есть потайная дверь, которую партия ещё не нашла и не искала: намёк ведущего (Инструкция, стр. 15) и
 *  кнопка «Осмотреть стену». ИИ-ведущий и живой ведущий намекают сами */
const secretNear = computed(() => walk.value && !!plan.value && secretsIn(plan.value, room.value, store.game?.secrets).length > 0 && !store.game?.searched?.includes(`${props.id}:${room.value}`) && (!hideText.value || store.room?.gm === 'script'))
/** осмотреть стену: без ведущего — команда партии, со сценарным ведущим — реплика ему (он же ведёт рассказ) */
function searchWall() {
  if (hideText.value) void store.sendChat('Осматриваем стену.', false)
  else void store.cmdOk('searchRoom', heroUid.value || undefined)
}
const around = computed(() => describeExits(exits.value))
/** «Площадь, § 41.» — где партия стоит */
const hereTitle = computed(() => {
  const r = plan.value ? roomOf(plan.value, room.value) : undefined
  if (!r) return 'Вы у входа.'
  const kind = `${r.kind[0].toUpperCase()}${r.kind.slice(1)}`
  // у двора и перекрёстка параграфа нет — называем только место
  return isYard(r.n) ? `${kind}.` : `${kind}, § ${r.n}.`
})
/** подпись помещения, куда можно вернуться: номер параграфа, у места без параграфа — его название */
const backLabel = (n: number) => (isYard(n) ? roomOf(plan.value!, n)?.kind ?? 'двор' : String(n))
/** сколько параграфов локации партия прошла (дворы без параграфа не считаются) */
const visitedCount = computed(() => visited.value.filter((n) => n > 0).length)
/** куда можно вернуться: помещения, где партия уже была; соседние сюда не входят — они уже названы среди выходов */
const back = computed(() => [...visited.value].filter((n) => n !== room.value && !exits.value.some((e) => e.to === n)).sort((a, b) => a - b))
/** выходы на плане: кольцо там, куда ведёт выход, — видно, какая дверь «вперёд и направо»; нажатие ведёт туда же, что
 *  и кнопка выхода. Наведение на кнопку подсвечивает кольцо, и наоборот */
const exitSpots = computed(() => {
  const pl = plan.value
  if (!walk.value || !pl) return []
  return exits.value.flatMap((e) => { const r = roomOf(pl, e.to); return r ? [{ ...e, x: r.x, y: r.y, label: `${REL_GO[e.rel]}: ${e.what}` }] : [] })
})
const hotExit = ref<number | null>(null)
/** подсветка пары «кнопка — кольцо» — только там, где есть наведение: на тач-экране она залипла бы после касания */
const canHover = typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover)').matches
const hot = (n: number | null) => { if (canHover) hotExit.value = n }
/** встреча в пути у игроков: одна колонка, без номеров и плана */
const roadPlayer = computed(() => props.id === 'doroga' && !tools.value && !hideText.value)
/** где план открыт: помещения, где партия была, и пути между ними; координаты — проценты ширины и высоты картинки */
const PLAN_ASPECT = 1087 / 1654
const opened = computed(() => {
  const pl = plan.value
  const rects: string[] = [], spots: string[] = []
  /** рамка всего открытого, в долях листа — к ней приближается план */
  const bounds = { x0: 1, y0: 1, x1: 0, y1: 0 }
  const grow = (x0: number, y0: number, x1: number, y1: number) => { bounds.x0 = Math.min(bounds.x0, x0); bounds.y0 = Math.min(bounds.y0, y0); bounds.x1 = Math.max(bounds.x1, x1); bounds.y1 = Math.max(bounds.y1, y1) }
  if (!walk.value || !pl) return { rects, spots, bounds: null }
  const seen = new Set(visited.value)
  const f = (v: number) => +v.toFixed(2)
  // расстояния — в процентах ширины листа (по высоте процент длиннее в 1/PLAN_ASPECT раза)
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot((a.x - b.x) * 100, ((a.y - b.y) * 100) / PLAN_ASPECT)
  const spot = (x: number, y: number, r: number) => { grow(x - r / 100, y - (r * PLAN_ASPECT) / 100, x + r / 100, y + (r * PLAN_ASPECT) / 100); spots.push(`<ellipse cx='${f(x * 100)}' cy='${f(y * 100)}' rx='${f(r)}' ry='${f(r * PLAN_ASPECT)}' fill='url(%23g)'/>`) }
  for (const r of pl.rooms) {
    if (!seen.has(r.n)) continue
    if (r.box) {
      // помещение с замкнутыми стенами открывается целиком и точно по стенам
      grow(r.box[0], r.box[1], r.box[2], r.box[3])
      // помещение внутри помещения (каморка в углу таверны, комната за потайной дверью) остаётся в тумане, пока партия
      // в нём не была: его контур — а без контура место его номера — вырезается из открытого прямоугольника
      const b = r.box
      const area = (x: number[]) => (x[2] - x[0]) * (x[3] - x[1])
      const holes: number[][] = []
      for (const o of pl.rooms) {
        if (o.n === r.n || o.n < 0 || seen.has(o.n)) continue
        if (o.box) {
          const h = [Math.max(b[0], o.box[0]), Math.max(b[1], o.box[1]), Math.min(b[2], o.box[2]), Math.min(b[3], o.box[3])]
          if (h[2] > h[0] && h[3] > h[1] && area(h) > 0.5 * area(o.box) && area(o.box) < 0.9 * area(b)) holes.push(h)
        } else if (o.x > b[0] && o.x < b[2] && o.y > b[1] && o.y < b[3]) {
          holes.push([Math.max(b[0], o.x - 0.026), Math.max(b[1], o.y - 0.013), Math.min(b[2], o.x + 0.026), Math.min(b[3], o.y + 0.013)])
        }
      }
      const d = (x: number[]) => `M${f(x[0] * 100)} ${f(x[1] * 100)}H${f(x[2] * 100)}V${f(x[3] * 100)}H${f(x[0] * 100)}Z`
      rects.push(holes.length ? `<path fill-rule='evenodd' d='${d(b)}${holes.map(d).join('')}'/>` : `<rect x='${f(b[0] * 100)}' y='${f(b[1] * 100)}' width='${f((b[2] - b[0]) * 100)}' height='${f((b[3] - b[1]) * 100)}'/>`)
    } else {
      // улица, двор, пещера: пятно тем шире, чем дальше до ближайшего соседа — номер соседнего непройденного помещения
      // в него не попадает
      const near = Math.min(...pl.rooms.filter((o) => o.n !== r.n).map((o) => dist(r, o)))
      spot(r.x, r.y, Math.max(7, Math.min(15, near * 0.92)))
    }
    // путь между двумя пройденными соседними помещениями тоже открыт: дорога от двери до двери не обрывается
    for (const e of r.exits) {
      const o = roomOf(pl, e.to)
      if (!o || !seen.has(o.n) || o.n < r.n) continue
      const steps = Math.max(1, Math.round(dist(r, o) / 5))
      for (let i = 1; i < steps + 1; i++) {
        const px = r.x + ((o.x - r.x) * i) / (steps + 1), py = r.y + ((o.y - r.y) * i) / (steps + 1)
        // прямая между номерами может лечь на чужой дом (улица его огибает): над непройденным помещением и вплотную
        // к нему путь не открывается — иначе в тумане проступали бы его стены и номер
        if (pl.rooms.some((q) => q.box && !seen.has(q.n) && px > q.box[0] - 0.03 && px < q.box[2] + 0.03 && py > q.box[1] - 0.02 && py < q.box[3] + 0.02)) continue
        spot(px, py, 5)
      }
    }
  }
  if (bounds.x1 <= bounds.x0) return { rects, spots, bounds: null }
  // выходы оттуда, где партия стоит, тоже в окне плана: кольцо выхода не оказывается за его краем
  for (const e of exitSpots.value) grow(e.x - 0.03, e.y - 0.03 * PLAN_ASPECT, e.x + 0.03, e.y + 0.03 * PLAN_ASPECT)
  return { rects, spots, bounds }
})
/**
 * План приближён к разведанной части: пока пройдено два-три помещения, весь лист — это экран пустого пергамента с точкой
 * внизу (на телефоне — полтора экрана). Окно шириной в колонку показывает открытое с полями; чем больше пройдено, тем
 * дальше отъезжает план, пока не покажется весь лист. У входа, когда ничего не открыто, виден верх листа с названием.
 * s — во сколько раз лист шире окна, hr — высота окна в долях его ширины, L и T — левый верхний угол окна в долях листа.
 */
const planFull = ref(false)
/** где на листе рисунок: выше — название, ниже — вензель (доли высоты листа) */
const DRAWING = { top: 0.13, bottom: 0.885 }
const WHOLE_SHEET = { s: 1, hr: 1 / PLAN_ASPECT, L: 0, T: 0 }
const planAuto = computed(() => {
  const b = opened.value.bounds
  if (!b) return { s: 1, hr: 0.62, L: 0, T: 0 }
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  const px = 0.07, py = px * PLAN_ASPECT
  // окно ходит по рисунку и не режет пополам название и вензель: они видны только на листе целиком
  const x0 = Math.max(0.03, b.x0 - px), x1 = Math.min(0.97, b.x1 + px), y0 = Math.max(DRAWING.top, b.y0 - py), y1 = Math.min(DRAWING.bottom, b.y1 + py)
  const rw = x1 - x0, rh = y1 - y0
  // крупнее, чем вдвое, картинка плана расплывается; окно не выше 1,15 своей ширины, пока лист можно отодвинуть
  let s = Math.min(2, 1 / rw)
  if ((rh * s) / PLAN_ASPECT > 1.15) s = (1.15 * PLAN_ASPECT) / rh
  s = Math.max(1, s)
  const hr = clamp((rh * s) / PLAN_ASPECT, 0.62, 1 / PLAN_ASPECT)
  const visW = 1 / s, visH = (hr * PLAN_ASPECT) / s
  if (visH > DRAWING.bottom - DRAWING.top) return WHOLE_SHEET
  return { s, hr, L: clamp((x0 + x1) / 2 - visW / 2, 0, 1 - visW), T: clamp((y0 + y1) / 2 - visH / 2, DRAWING.top, DRAWING.bottom - visH) }
})
/** есть ли что приближать: когда открыт почти весь лист, окно и так показывает его целиком */
const planZoomable = computed(() => planAuto.value.s > 1.02 || planAuto.value.hr < 1 / PLAN_ASPECT - 0.02)
const planView = computed(() => (planFull.value || !planZoomable.value ? WHOLE_SHEET : planAuto.value))
const planTransform = computed(() => ({ transform: `translate(${(-planView.value.L * planView.value.s * 100).toFixed(2)}%, ${(-planView.value.T * planView.value.s * 100).toFixed(2)}%) scale(${planView.value.s.toFixed(3)})` }))
const hereSpot = computed(() => (walk.value && plan.value ? roomOf(plan.value, room.value) ?? null : null))
/**
 * План в тумане — лист из Книги, на котором рисунок проступает по мере пути: маска на картинке оставляет рамку-свиток,
 * название и вензель, а из рисунка — только места, где партия была (туманом-заливкой лист был бы чёрным прямоугольником).
 * Поля листа: на всех 14 планах рисунок лежит в 11,9–87,7 % ширины и 15,3–87,1 % высоты, название — выше 12,1 %,
 * вензель — ниже 90 %.
 */
const PLAN_MARGIN = { top: 13.5, right: 9.5, bottom: 11.2, left: 9.5 }
const planMask = computed(() => {
  const m = PLAN_MARGIN
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'>`
    + `<defs><radialGradient id='g'><stop offset='.62'/><stop offset='1' stop-opacity='0'/></radialGradient></defs>`
    + `<path d='M0 0H100V${m.top}H0ZM0 ${100 - m.bottom}H100V100H0ZM0 0H${m.left}V100H0ZM${100 - m.right} 0H100V100H${100 - m.right}Z'/>`
    + opened.value.rects.join('') + opened.value.spots.join('') + '</svg>'
  const mask = `url("data:image/svg+xml,${svg.replace(/</g, '%3C').replace(/>/g, '%3E')}") center / 100% 100% no-repeat`
  return { mask, WebkitMask: mask }
})
/** ведущему: связи помещений поверх плана — чтобы разметку (tools/plans) можно было проверить глазами */
const showLinks = ref(false)
const planLinks = computed(() => {
  if (!plan.value) return []
  const out: { key: string; x1: number; y1: number; x2: number; y2: number; door: boolean }[] = []
  for (const r of plan.value.rooms) for (const e of r.exits) {
    const b = roomOf(plan.value, e.to)
    // связь в обе стороны рисуется один раз; односторонняя — от своего помещения
    if (!b || (r.n > e.to && b.exits.some((x) => x.to === r.n))) continue
    out.push({ key: `${r.n}-${e.to}-${e.via}`, x1: r.x * 100, y1: r.y * 100, x2: b.x * 100, y2: b.y * 100, door: e.via !== 'проход' })
  }
  return out
})
/** перейти в помещение по плану: с ведущим — сказать ему, куда идём; без него — команда партии */
async function go(n: number) {
  // сценарный ведущий: переход, а за столом из нескольких игроков — предложение команде (отсчёт в чате)
  if (hideText.value && store.room?.gm === 'script') { void store.moveRoom(n); return }
  // ИИ-ведущему и живому ведущему говорим словами, куда идём
  if (hideText.value) { void store.sendChat(n > 0 ? `Идём в помещение ${n}.` : 'Идём туда.', store.aiGm); return }
  if (await store.cmdOk('moveTo', n)) revealText()
}
const textCol = ref<HTMLElement | null>(null)
/** на телефоне текст параграфа ниже номеров — прокрутить к нему после выбора */
function revealText() {
  if (window.innerWidth > 900) return
  void nextTick(() => textCol.value?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }))
}
function pick(n: number) {
  if (!hideText.value) { open(n); revealText(); return }
  current.value = n
  void store.sendChat(`Идём в помещение ${n}.`, store.aiGm)
}

function open(n: number) {
  // по плану открытый параграф — это помещение, где стоит партия: «открыть» значит перейти туда
  if (walk.value && !hideText.value) { if (n !== room.value) void go(n); return }
  if (!canOpen(n)) return
  current.value = n
  revealed.value = false
  fullText.value = false
  lastFinal.value = ''
  // игроки помещения сами не отмечают: вошли — значит, были. Встреча в пути остаётся за партией, пока не разыграна
  if (!tools.value && !hideText.value && !visited.value.includes(n)) void store.markVisited(props.id, n)
}
/** встреча в пути, на которой стоит партия: открывается сама, без номеров */
const roadNext = () => (props.id === 'doroga' && !tools.value ? store.game?.pendingRoad[0] ?? 0 : 0)
onMounted(async () => {
  if (store.game && store.game.locationId !== props.id && props.id !== 'doroga' && store.worldNode?.locationId === props.id && !gone.value) await store.enterLocation(props.id)
  const p = Number(route.query.p) || roadNext()
  if (p) open(p)
})
// по плану текст показывает то помещение, где партия стоит (в сетевой игре её ведёт любой из игроков)
watch([walk, room, hideText], () => {
  if (!walk.value || hideText.value) return
  // партию вынесло из локации последствием книги: параграф остаётся на экране — исход ещё читают
  if (away.value && current.value !== null) return
  if (current.value === room.value) return
  current.value = room.value
  revealed.value = false
  fullText.value = false
  lastFinal.value = ''
}, { immediate: true })
watch(() => route.query.p, (p) => { if (p) open(Number(p)) })

/** напоминания-рефери: герой при смерти, яд, не выбрано заклинание (src/game/referee.ts) */
const notes = computed(() => (store.game ? reminders(store.game) : []))
/** бой начат сам — по книге монстры нападают: экран боя не открывается, чтобы сцену можно было дочитать */
function startAmbush(specs: EncounterSpec[], place: string) {
  if (current.value) store.markVisited(props.id, current.value)
  void store.startEncounter(specs, `/location/${props.id}${current.value ? `?p=${current.value}` : ''}`, place)
}
/** place — этап книги, где начат бой: его итог откроет исходы этапа */
function startFight(specs: EncounterSpec[], place?: string) {
  picker.value = false
  if (current.value) store.markVisited(props.id, current.value)
  store.startEncounter(specs, `/location/${props.id}${current.value ? `?p=${current.value}` : ''}`, place)
  router.push('/combat')
}
function done() {
  if (!current.value) return
  store.markVisited(props.id, current.value)
  if (props.id === 'doroga') store.dismissRoad(current.value)
}
function next() {
  if (!loc.value || current.value === null) return
  const i = loc.value.paragraphs.findIndex((p) => p.n === current.value)
  const nxt = loc.value.paragraphs[i + 1]
  done()
  if (nxt) open(nxt.n)
}
function leave() { store.leaveLocation(); router.push('/map') }

// ---------- встреча в пути ----------
/** встреча на экране ещё за партией (не разыграна и не отпущена) */
const roadHere = computed(() => props.id === 'doroga' && !tools.value && !hideText.value && current.value !== null && !!store.game?.pendingRoad.includes(current.value))
/** почему партию ещё не отпускает: бой, бросок, последствия, опасная проверка удачи (src/game/tree.ts, unresolved) */
const roadWhy = computed(() => {
  if (!roadHere.value || !paragraph.value) return ''
  if (store.game?.combat && !store.game.combat.finished) return 'Сначала закончите бой.'
  const what = unresolved(paragraphTree(paragraph.value), `doroga:${paragraph.value.n}`, store.game?.claimed ?? [])
  return what === 'fight' ? 'На партию нападают — сначала бой.' : what === 'dice' ? 'Сначала бросьте кубик.' : what === 'effects' ? 'Сначала примите последствия.' : what === 'luck' ? 'Сначала проверьте удачу.' : ''
})
/** куда партия шла, когда её остановила встреча */
const journeyName = computed(() => store.world?.nodes.find((n) => n.id === store.game?.journey)?.name ?? '')
/** встреча разыграна: идти дальше к цели (в пути может случиться новая встреча) или остаться на этой клетке */
async function roadOn(onward: boolean) {
  if (roadWhy.value || current.value === null) return
  await store.dismissRoad(current.value)
  const to = store.game?.journey
  if (onward && to) await store.travelTo(to)
  const nxt = roadNext()
  if (!nxt) { void router.push('/map'); return }
  current.value = null
  await router.replace({ path: '/location/doroga', query: { p: nxt } })
  open(nxt)
}
async function finalAttack() {
  if (!heroUid.value) return
  // зал с фонтаном считается пройденным, как только в нём начали схватку (иначе движок не пускает в дуэль)
  if (current.value) await store.markVisited(props.id, current.value)
  const won = await store.finalDuelAttack(heroUid.value)
  lastFinal.value = won ? 'Попадание! Чёрный маг повержен.' : 'Промах — маг отвечает огненным шаром (см. журнал).'
  if (won && current.value) store.markVisited(props.id, current.value)
}
async function fountain() {
  if (current.value) await store.markVisited(props.id, current.value)
  await store.drinkFountain()
}
function trap() { if (heroUid.value) store.trapFound(heroUid.value) }
function lives(n: number) { if (heroUid.value) store.adjustLives(heroUid.value, n) }
function coins(n: number) { if (heroUid.value) store.adjustMoney(heroUid.value, n) }
function artifact() { if (heroUid.value) store.findArtifact(heroUid.value) }
function scroll() { if (heroUid.value) store.giveScroll(heroUid.value) }
</script>

<template>
  <div v-if="!loc" class="card">Локация не найдена.</div>
  <template v-else>
    <div class="row between" style="margin-bottom:.6rem">
      <h1 :title="`Книга Жизни, стр. ${loc.pages[0]}–${loc.pages[1]}`">{{ loc.name }} <span v-if="tools" class="badge">Книга Жизни, стр. {{ loc.pages[0] }}–{{ loc.pages[1] }}</span> <span v-if="visitedCount && (id !== 'doroga' || tools)" class="badge accent">пройдено {{ visitedCount }} из {{ loc.paragraphs.length }}</span></h1>
      <div class="row loc-tools">
        <router-link v-if="services.includes('shop') || services.includes('tavern')" class="btn" to="/shop" aria-label="Лавка и трактир"><Store :size="16" aria-hidden="true" /><span>Лавка<span class="hide-phone"> / трактир</span></span></router-link>
        <button v-if="tools" aria-label="Произвольный бой" title="Бой с любыми монстрами из Бестиария" @click="picker = true"><Swords :size="16" aria-hidden="true" /><span class="hide-phone">Произвольный бой</span><span class="phone-only">Бой</span></button>
        <button v-if="store.game?.locationId === id" aria-label="Покинуть локацию" @click="leave"><LogOut :size="16" aria-hidden="true" /><span>Покинуть<span class="hide-phone"> локацию</span></span></button>
        <router-link v-else class="btn" to="/map"><MapIcon :size="16" aria-hidden="true" />Карта</router-link>
      </div>
    </div>
    <div v-if="store.game?.combat && !store.game.combat.finished" class="card tight row between">
      <span><b>Идёт бой</b> — противники ждут на экране боя.</span>
      <router-link class="btn small danger" to="/combat">На экран боя</router-link>
    </div>
    <div v-if="notes.length" class="card tight small"><b>Напоминание:</b> {{ notes.join(' ') }}</div>
    <div v-if="away && paragraph" class="card tight row between">
      <span>{{ gone ? `${loc.name}: этого места больше нет.` : 'Партия снаружи: локация позади.' }} Дальше — по карте.</span>
      <router-link class="btn small primary" to="/map"><MapIcon :size="15" aria-hidden="true" />К карте</router-link>
    </div>
    <div v-if="id === 'doroga' && tools && store.game?.pendingRoad.length" class="card tight row">
      <b>Встречи в пути:</b>
      <button v-for="(n, i) in store.game.pendingRoad" :key="i" class="small" @click="open(n)">§ {{ n }}</button>
    </div>
    <!-- партию только что вынесло наружу последствием книги: параграф с исходом остаётся на экране -->
    <div v-if="!here && !(away && paragraph)" class="card">
      <p>{{ gone ? `${loc.name}: этого места больше нет — войти некуда.` : 'Партия не в этой локации. Войти можно с карты, когда партия до неё дойдёт.' }}</p>
      <router-link class="btn" to="/map"><MapIcon :size="16" aria-hidden="true" />К карте</router-link>
    </div>
    <!-- телефон: сначала текст и действия параграфа, под ними — куда идти дальше, затем план -->
    <div v-else class="loc-layout" :class="{ 'chat-first': hideText || walk, road: roadPlayer }">
      <div v-if="!roadPlayer" class="loc-nums">
        <div v-if="walk && !away" class="card tight">
          <p style="margin:0 0 .5rem"><b>{{ hereTitle }}</b> {{ around }} <HintTip label="Как ходить по локации">Идти можно в соседнее помещение или вернуться в пройденное. План открывается по мере пути; кольца на нём — выходы отсюда, их тоже можно нажимать.</HintTip></p>
          <p v-if="barred" class="small guard-note"><ShieldAlert :size="15" aria-hidden="true" /> Дальше не пройти, пока бой не выигран: на пути {{ barred }}. Вернуться туда, где уже были, и уйти из локации — можно.</p>
          <div class="row exits">
            <button v-for="e in exits" :key="e.to" class="small" :class="{ ghost: e.known, hot: hotExit === e.to, barred: !!barred && !e.known }" @click="go(e.to)" @mouseenter="hot(e.to)" @mouseleave="hot(null)" @focus="hot(e.to)" @blur="hot(null)">{{ REL_GO[e.rel] }}: {{ e.what }}<span v-if="e.known && !isYard(e.to)"> · § {{ e.to }}</span></button>
          </div>
          <template v-if="secretNear">
            <p v-if="!hideText" class="book-text secret-hint">{{ SECRET_HINT }}</p>
            <div class="row"><button class="small" @click="searchWall"><Search :size="15" aria-hidden="true" /> Осмотреть стену</button>
              <HintTip label="Потайные двери">Вор или маг находят потайную дверь сразу, вор получает за неё 400 очков опыта. Без них стену осматривает выбранный герой — проверка удачи 12; не удалось — до нового прихода в локацию.</HintTip></div>
          </template>
          <template v-if="back.length">
            <p class="small muted" style="margin:.6rem 0 .3rem">Вернуться в пройденное:</p>
            <div class="numgrid back"><button v-for="n in back" :key="n" class="visited" @click="go(n)">{{ backLabel(n) }}</button></div>
          </template>
        </div>
        <div v-else class="card tight">
          <div class="numgrid">
            <button v-for="p in loc.paragraphs" :key="p.n" :class="{ visited: visited.includes(p.n), active: p.n === current }" :title="hideText ? 'идти сюда' : tools && (p.segments || p.tree) ? 'есть выбор' : ''" @click="pick(p.n)">{{ p.n }}<sup v-if="tools && (p.segments || p.tree) && !hideText" style="color:var(--accent)">•</sup></button>
          </div>
          <p class="small muted" style="margin:.4rem 0 0">{{ hideText ? 'Нажмите номер, чтобы пойти в это помещение. Пройденные приглушены.' : !tools ? 'Номера соответствуют плану локации. Приглушены помещения, где партия уже была.' : id === 'doroga' ? 'Ведущий выбирает любое приключение из главы «Дорога».' : 'Номера соответствуют плану локации. Пройденные приглушены, точкой отмечены параграфы с выбором.' }}</p>
        </div>
      </div>
      <div v-if="planSrc" class="loc-plan">
        <div v-if="walk" class="card tight">
          <div class="plan-view" :style="{ '--hr': planView.hr.toFixed(3) }">
            <div class="plan-wrap" :style="planTransform">
              <img class="plan-img fogged" :style="planMask" :src="planSrc" :alt="`План: ${loc.name}`" />
              <svg v-if="hereSpot" class="map-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <!-- где стоит партия: кольцо, номер помещения виден сквозь него -->
                <ellipse class="plan-here" :cx="hereSpot.x * 100" :cy="hereSpot.y * 100" rx="3.4" :ry="3.4 * PLAN_ASPECT" />
              </svg>
              <button v-for="e in exitSpots" :key="e.to" class="plan-exit" :class="{ hot: hotExit === e.to, known: e.known }" :style="{ left: e.x * 100 + '%', top: e.y * 100 + '%', '--s': planView.s.toFixed(3) }" :title="e.label" :aria-label="e.label" @click="go(e.to)" @mouseenter="hot(e.to)" @mouseleave="hot(null)" @focus="hot(e.to)" @blur="hot(null)" />
            </div>
            <button v-if="planZoomable" class="small icon plan-zoom" :title="planFull ? 'Приблизить к пройденному' : 'Показать весь лист'" :aria-label="planFull ? 'Приблизить к пройденному' : 'Показать весь лист'" :aria-pressed="planFull" @click="planFull = !planFull"><component :is="planFull ? Minimize2 : Maximize2" :size="15" aria-hidden="true" /></button>
          </div>
        </div>
        <div v-else class="card tight">
          <div class="plan-wrap">
            <a :href="planSrc" target="_blank" rel="noopener" title="Открыть план целиком"><img class="plan-img" :src="planSrc" :alt="`План: ${loc.name}`" /></a>
            <svg v-if="showLinks && plan" class="map-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <line v-for="l in planLinks" :key="l.key" :x1="l.x1" :y1="l.y1" :x2="l.x2" :y2="l.y2" class="plan-link" :class="{ door: l.door }" />
              <ellipse v-for="r in plan.rooms" :key="r.n" :cx="r.x * 100" :cy="r.y * 100" rx=".55" :ry=".55 * PLAN_ASPECT" class="plan-dot" />
            </svg>
          </div>
          <label v-if="plan && tools" class="switch-row" style="margin-top:.4rem"><input v-model="showLinks" type="checkbox" class="switch" /><span>показать связи помещений (красные — двери и лестницы, зелёные — открытые проходы)</span></label>
        </div>
      </div>
      <div ref="textCol" class="loc-text">
        <div v-if="hideText" class="card">
          <template v-if="store.aiGm">
            <h3>Ведущий <HintTip label="Как играть с ведущим">Выберите, куда идти, кнопкой выхода или напишите, что делают герои.</HintTip></h3>
            <GmChat height="58vh" />
          </template>
          <template v-else>
            <h3>Текст читает ведущий <HintTip label="Как играть с ведущим">Выходы и номера на плане — куда вы идёте; ведущий описывает, что вы видите, и разыгрывает события.</HintTip></h3>
            <GmChat height="40vh" />
          </template>
        </div>
        <div v-else-if="!paragraph && roadPlayer" class="card empty">Встреч в пути нет — возвращайтесь к карте.<router-link class="btn small" to="/map"><MapIcon :size="15" aria-hidden="true" />К карте</router-link></div>
        <div v-else-if="!paragraph" class="card empty">{{ !walk ? 'Выберите номер параграфа.' : isYard(room) ? `${hereTitle} Здесь тихо — выберите, куда идти дальше.` : 'Партия у входа в локацию. Выберите, куда идти.' }}</div>
        <div v-else class="card">
          <div class="row between">
            <h2>{{ id === 'doroga' && !tools ? 'Встреча в пути' : `§ ${paragraph.n}` }} <HintTip v-if="staged && !fullText && (!gm || revealed)" label="Как читать параграф">Варианты со стрелкой — выбор партии. Исходы боя, проверки удачи и броска откроются сами.</HintTip></h2>
            <div class="row">
              <label class="row small" style="gap:.3rem">Действует
                <select v-model="heroUid" class="small"><option v-for="h in activeHeroes" :key="h.uid" :value="h.uid">{{ h.name }}</option></select>
              </label>
            </div>
          </div>
          <p v-if="roadHere" class="small muted" style="margin:0 0 .5rem">Разыграйте встречу — и партия пойдёт дальше.</p>

          <div v-if="gm && !revealed" class="row"><span class="muted">Режим ведущего: текст скрыт от игроков.</span><button class="small" @click="revealed = true">Показать текст</button></div>
          <template v-else-if="!fullText">
            <BookStages :loc="loc.id" :loc-name="loc.name" :paragraph="paragraph" :hero-uid="heroUid" @fight="startFight" @ambush="startAmbush" @goto="(n) => { if (!walk) done(); open(n) }" />
          </template>
          <template v-else>
            <p class="paragraph-text">{{ paragraphText(paragraph) }}</p>
            <!-- полный текст: действия — по этапам с теми же отметками, что и при показе по этапам; исходы бросков — только броском -->
            <template v-for="n in nodes" :key="'fa' + n.id"><ParagraphActions v-if="n.hints && typeof n.on !== 'object'" :hints="n.hints" :hero-uid="heroUid" :place="`${loc.id}:${paragraph.n}:${n.id}`" @fight="(s) => startFight(s, `${loc!.id}:${paragraph!.n}:${n.id}`)" /></template>
          </template>

          <div v-if="isFinal" class="card tight" style="border-color:var(--accent);margin-top:.6rem">
            <h3>Схватка с Чёрным магом</h3>
            <p class="small muted">Попасть в мага — бросок удачи 15. При промахе маг бросает огненный шар: удача 11, иначе −1к18 жизней. Попадание — победа.</p>
            <FinaleScroll v-if="store.game?.victory" title="Победа!" tone="victory">{{ store.game.victory.heroName }} сразил Чёрного мага на {{ store.game.victory.day }}-й день. Ворота Инкардагот остались закрыты.</FinaleScroll>
            <button v-else class="primary" @click="finalAttack"><Swords :size="16" aria-hidden="true" />Атаковать Чёрного мага (удача 15)</button>
            <p v-if="lastFinal" class="small" style="color:var(--note);margin:.3rem 0 0">{{ lastFinal }}</p>
            <div class="row" style="margin-top:.4rem"><button class="small" @click="fountain">Выпить из фонтана (все жизни и мана)</button></div>
          </div>
          <div v-else-if="id === 'krepost-korolya-nazgulov' && current === 22 && fountainOpen" class="row" style="margin-top:.6rem">
            <button class="small" @click="fountain">Выпить из фонтана (+5 жизней каждому)</button>
          </div>

          <!-- встреча в пути не отпускает, пока не разыграна; потом — дальше к цели или остаться на этой клетке -->
          <div v-if="roadHere" class="road-next">
            <p v-if="roadWhy" class="small" style="color:var(--note);margin:0">{{ roadWhy }}</p>
            <div class="row">
              <button class="primary" :disabled="!!roadWhy" @click="roadOn(true)">{{ journeyName ? `Продолжить путь: ${journeyName}` : 'Встреча позади — к карте' }}</button>
              <button v-if="journeyName" class="small" :disabled="!!roadWhy" @click="roadOn(false)">Остаться здесь</button>
            </div>
          </div>

          <!-- ручные инструменты ведущего: игроки проходят параграф по этапам, без «пропустить» и правки героев -->
          <div v-if="tools" class="row" style="margin-top:.8rem">
            <button class="small" @click="done">Отметить пройденным</button>
            <button class="small" @click="next">Дальше →</button>
            <button v-if="staged && (!gm || revealed)" class="small" @click="fullText = !fullText">{{ fullText ? 'По этапам' : 'Весь текст' }}</button>
          </div>
          <details v-if="tools" style="margin-top:.6rem"><summary class="small muted">Другие действия</summary>
            <div class="row" style="margin-top:.4rem">
              <button class="small" @click="trap">Ловушка/тайник найден (+400)</button>
              <button class="small" @click="coins(-10)">−10 монет</button>
              <button class="small" @click="coins(10)">+10 монет</button>
              <button class="small" @click="artifact">Артефакт</button>
              <button class="small" @click="scroll">Случайный свиток</button>
              <button class="small" @click="lives(-1)">−1 жизнь</button>
              <button class="small" @click="lives(-3)">−3 жизни</button>
              <button class="small" @click="lives(3)">+3 жизни</button>
            </div>
          </details>
          <!-- как на странице Книги: вензель со щитом внизу, в щите — номер -->
          <!-- у встречи в пути номера нет: игроку он не нужен (заголовок его тоже не называет) -->
          <div class="flourish" aria-hidden="true"><span v-if="!roadPlayer">{{ paragraph.n }}</span></div>
        </div>
      </div>
    </div>
    <MonsterPicker v-if="picker" @close="picker = false" @start="startFight" />
  </template>
</template>
