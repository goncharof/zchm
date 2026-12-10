<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Maximize2, Minimize2 } from 'lucide-vue-next'
import { idx } from '@/data'
import { knownNodes, shortestRoute, travelSpeed } from '@/engine/world'
import { useGameStore } from '@/stores/game'
import { plural } from '@/ui/format'
import HintTip from '@/components/HintTip.vue'

const store = useGameStore()
const router = useRouter()
const mapSrc = `${import.meta.env.BASE_URL}img/map/world.jpg`
const selectedId = ref<string | null>(null)
const selected = computed(() => store.world?.nodes.find((n) => n.id === selectedId.value) ?? null)
const route = computed(() => (store.world && store.game?.worldNodeId && selectedId.value ? shortestRoute(store.world, store.game.worldNodeId, selectedId.value) : null))
// верхом — если конь есть у каждого живого (как в движке: погибших везут)
const mounted = computed(() => {
  const living = store.heroes.filter((h) => !h.status.dead)
  return living.length > 0 && living.every((h) => h.inventory.some((e) => e.kind === 'item' && e.ref === 'kon'))
})
const flying = computed(() => !!store.game?.flight)
/** глава Книги Жизни этого места, если её название не совпадает с надписью на карте («Город Жрецов» — «Замок жрецов») */
const chapter = computed(() => {
  const name = selected.value?.locationId ? idx.locationById.get(selected.value.locationId)?.name : undefined
  return name && name.toLowerCase().replace(/ё/g, 'е') !== selected.value!.name.toLowerCase().replace(/ё/g, 'е') ? name : ''
})
/** дней пути: клетка в день, верхом — две, на драконе — три */
const daysFor = (cells: number) => Math.ceil(cells / travelSpeed(mounted.value, flying.value))
const days = computed(() => (route.value ? daysFor(route.value.days) : 0))
const how = computed(() => (flying.value ? 'на драконе' : mounted.value ? 'верхом' : ''))
const current = computed(() => store.worldNode)
// ХАУСРУЛ: карта открывается постепенно. Игроки видят места, где были, и куда от них ведут дороги; остальное — в тумане.
// Живой ведущий («Режим ведущего», хозяин комнаты с ведущим-человеком) видит карту целиком.
const fog = computed(() => !store.gmTools)
const knowledge = computed(() => (store.world && store.game ? knownNodes(store.world, store.game) : null))
/** точки карты, куда можно пойти: локации и кресты дорог (развилка без креста — не клетка); там, где партия стоит,
 *  метка видна всегда */
const shownNodes = computed(() => (store.world?.nodes ?? []).filter((n) => (n.kind !== 'fork' || n.id === current.value?.id) && (!fog.value || !knowledge.value || knowledge.value.known.has(n.id))))
/** просветы в тумане: большой — локация, где партия была, малый — локация, куда ведёт дорога; по известным дорогам —
 *  полоса (кресты видны в ней). Координаты — в процентах ширины и высоты карты; ry учитывает, что карта не квадратная */
const clearings = computed(() => {
  const w = store.world
  const k = knowledge.value
  if (!w || !k) return { spots: [], roads: [] }
  const aspect = w.width / w.height
  const spots = w.nodes.filter((n) => k.known.has(n.id) && (n.locationId || n.id === current.value?.id)).map((n) => { const r = !n.locationId ? 6 : k.seen.has(n.id) ? 13 : 7; return { id: n.id, x: n.x * 100, y: n.y * 100, rx: r, ry: r * aspect } })
  const byId = new Map(w.nodes.map((n) => [n.id, n]))
  const roads = w.edges.filter((e) => k.known.has(e.from) && k.known.has(e.to))
    .map((e) => { const a = byId.get(e.from)!; const b = byId.get(e.to)!; return [a.x * 100, a.y * 100, b.x * 100, b.y * 100] })
  return { spots, roads }
})
// нельзя уйти дальше, не разыграв встречу в пути (игроки проходят всё сами)
const roadFirst = computed(() => fog.value && (store.game?.pendingRoad.length ?? 0) > 0)
/** встреча остановила партию в пути: куда она шла и сколько ещё идти */
const journey = computed(() => {
  const to = store.game?.journey
  const node = to ? store.world?.nodes.find((n) => n.id === to) : undefined
  const r = node && store.world && store.game?.worldNodeId ? shortestRoute(store.world, store.game.worldNodeId, node.id) : null
  return node && r && r.days > 0 ? { id: node.id, name: node.name, days: daysFor(r.days) } : null
})

const routeSegments = computed(() => {
  if (!route.value || !store.world || route.value.nodes.length < 2) return []
  const byId = new Map(store.world.nodes.map((n) => [n.id, n]))
  const out: number[][] = []
  for (let i = 1; i < route.value.nodes.length; i++) {
    const a = byId.get(route.value.nodes[i - 1])!
    const b = byId.get(route.value.nodes[i])!
    out.push([a.x * 100, a.y * 100, b.x * 100, b.y * 100])
  }
  return out
})
/**
 * Карта приближена к разведанной части: пока партия знает один город и дорогу от него, вся карта — это рамка тумана
 * с пятном в углу. Окно карты показывает разведанное с полями и отъезжает по мере пути, пока не покажется вся карта;
 * кнопка в углу показывает её целиком. На тач-экране карта не мельче MIN_TOUCH_PX в ширину (иначе в крест дороги не
 * попасть пальцем) и двигается пальцем в обе стороны; с мышью разведанное всегда помещается в окно.
 * s — во сколько раз карта шире окна, L и T — левый верхний угол окна в долях карты.
 */
const MIN_TOUCH_PX = 960
/** крупнее карта расплывается (картинка 2400 px) и теряет очертания */
const MAX_ZOOM = 2.4
const scroller = ref<HTMLElement | null>(null)
const box = ref({ w: 0, h: 0 })
const coarse = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches
const mapFull = ref(false)
/** рамка разведанного в долях карты: просветы вокруг городов (ядро пятна, без размытого края) и известные кресты */
const explored = computed(() => {
  const w = store.world, k = knowledge.value
  if (!w || !k || !fog.value) return null
  const b = { x0: 1, y0: 1, x1: 0, y1: 0 }
  const grow = (x: number, y: number, rx: number, ry: number) => { b.x0 = Math.min(b.x0, x - rx); b.y0 = Math.min(b.y0, y - ry); b.x1 = Math.max(b.x1, x + rx); b.y1 = Math.max(b.y1, y + ry) }
  const aspect = w.width / w.height
  for (const sp of clearings.value.spots) grow(sp.x / 100, sp.y / 100, (sp.rx * 0.7) / 100, (sp.ry * 0.7) / 100)
  for (const n of w.nodes) if (k.known.has(n.id)) grow(n.x, n.y, 0.03, 0.03 * aspect)
  return b.x1 > b.x0 ? { x0: Math.max(0, b.x0), y0: Math.max(0, b.y0), x1: Math.min(1, b.x1), y1: Math.min(1, b.y1) } : null
})
const zoom = computed(() => {
  const w = store.world
  const { w: bw, h: bh } = box.value
  if (!w || !bw || !bh) return { s: 1, L: 0, T: 0, fits: true }
  const aspect = w.width / w.height
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  const sMin = coarse ? Math.max(1, MIN_TOUCH_PX / bw) : 1
  /** высота окна в долях высоты карты при масштабе 1 */
  const winH = (bh / bw) * aspect
  const b = mapFull.value ? null : explored.value
  let s = sMin
  if (b) s = clamp(Math.min(1 / (b.x1 - b.x0), winH / (b.y1 - b.y0)), sMin, Math.max(sMin, MAX_ZOOM))
  const visW = Math.min(1, 1 / s), visH = Math.min(1, winH / s)
  const fits = !!b && b.x1 - b.x0 <= visW + 1e-6 && b.y1 - b.y0 <= visH + 1e-6
  // разведанное помещается — оно по центру окна; нет (тач-экран, вся карта) — по центру партия
  const cx = fits ? (b!.x0 + b!.x1) / 2 : current.value?.x ?? 0.5
  const cy = fits ? (b!.y0 + b!.y1) / 2 : current.value?.y ?? 0.5
  return { s, L: clamp(cx - visW / 2, 0, 1 - visW), T: clamp(cy - visH / 2, 0, 1 - visH), fits }
})
/** есть ли что приближать: карта разведана почти вся — окно и так показывает её целиком */
const zoomable = computed(() => {
  if (!fog.value || !explored.value) return false
  if (mapFull.value) return true
  const sMin = coarse && box.value.w ? Math.max(1, MIN_TOUCH_PX / box.value.w) : 1
  return zoom.value.s > sMin * 1.04
})
/** окно встаёт на своё место прокруткой: с мышью карта не двигается (overflow: hidden), пальцем её можно листать */
function place() {
  const el = scroller.value, w = store.world
  if (!el || !w || !box.value.w) return
  const mapW = zoom.value.s * box.value.w
  el.scrollLeft = zoom.value.L * mapW
  el.scrollTop = zoom.value.T * (mapW * w.height) / w.width
}
let observer: ResizeObserver | null = null
function measure() { const el = scroller.value; if (el) box.value = { w: el.clientWidth, h: el.clientHeight } }
onMounted(() => {
  measure()
  if (scroller.value && typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(measure); observer.observe(scroller.value) }
  void nextTick(place)
})
onBeforeUnmount(() => observer?.disconnect())
watch(() => [zoom.value.s, zoom.value.L, zoom.value.T, store.world, current.value?.id], () => void nextTick(place))
function isVisited(locationId?: string) {
  return !!locationId && (store.game?.visited[locationId]?.length ?? 0) > 0
}
/** встреча в пути открывается сама — номера параграфов главы «Дорога» игроку не нужны */
const toEncounter = () => router.push('/location/doroga')
async function go(to = selectedId.value) {
  if (!to || roadFirst.value) return
  selectedId.value = null
  await store.travelTo(to)
  if (fog.value && store.game?.pendingRoad.length) void toEncounter()
}
function enter(locationId: string) {
  store.enterLocation(locationId)
  router.push(`/location/${locationId}`)
}
</script>

<template>
  <div v-if="!store.heroes.length" class="card empty">Сначала соберите партию.<router-link class="btn small" to="/party">К партии</router-link></div>
  <div v-else class="cols c21">
    <div>
      <div v-if="!store.world" class="card">Карта мира не загружена (нет src/data/world.json).</div>
      <div v-else class="map-frame">
      <div ref="scroller" class="map-scroll" :style="{ '--map-aspect': `${store.world.width} / ${store.world.height}` }">
      <div class="map-wrap" :style="{ width: `${(zoom.s * 100).toFixed(2)}%` }">
        <img :src="mapSrc" alt="Карта мира" />
        <svg v-if="fog && knowledge" class="map-svg map-fog" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <radialGradient id="fog-hole"><stop offset="0" stop-color="#000" /><stop offset=".55" stop-color="#000" /><stop offset="1" stop-color="#000" stop-opacity="0" /></radialGradient>
            <mask id="fog-mask">
              <rect width="100" height="100" fill="#fff" />
              <line v-for="(r, i) in clearings.roads" :key="'r' + i" :x1="r[0]" :y1="r[1]" :x2="r[2]" :y2="r[3]" stroke="#000" stroke-width="5" stroke-linecap="round" />
              <ellipse v-for="s in clearings.spots" :key="s.id" :cx="s.x" :cy="s.y" :rx="s.rx" :ry="s.ry" fill="url(#fog-hole)" />
            </mask>
          </defs>
          <rect class="fog-fill" width="100" height="100" mask="url(#fog-mask)" />
        </svg>
        <svg class="map-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <line v-for="(s, i) in routeSegments" :key="i" :x1="s[0]" :y1="s[1]" :x2="s[2]" :y2="s[3]" class="route-line" />
        </svg>
        <button v-for="n in shownNodes" :key="n.id" class="map-node"
          :class="{ cross: !n.locationId, current: n.id === current?.id, selected: n.id === selectedId, visited: isVisited(n.locationId), 'anchor-left': !!n.locationId && n.x < 0.14, 'anchor-right': !!n.locationId && n.x > 0.86 }"
          :style="{ left: n.x * 100 + '%', top: n.y * 100 + '%' }" :title="n.name" :aria-label="n.name" @click="selectedId = n.id">
          <span v-if="n.locationId" class="map-name">{{ n.name }}<span v-if="isVisited(n.locationId)" class="visited-mark"> ✓</span></span>
        </button>
      </div>
      </div>
      <button v-if="zoomable" class="small icon plan-zoom" :title="mapFull ? 'Приблизить к разведанному' : 'Показать всю карту'" :aria-label="mapFull ? 'Приблизить к разведанному' : 'Показать всю карту'" :aria-pressed="mapFull" @click="mapFull = !mapFull"><component :is="mapFull ? Minimize2 : Maximize2" :size="15" aria-hidden="true" /></button>
      </div>
      <p class="small muted map-hint">Карту можно двигать пальцем. Нажмите город или крест на дороге, чтобы проложить путь.</p>
    </div>
    <div>
      <div class="card">
        <h2>День {{ store.game?.day }} <HintTip align="right" label="Как путешествовать">Идти можно только по дорогам: клетка (красный крест) в день, верхом — две, на призрачном драконе — три. Остановиться можно в городе или на любом кресте. Каждый день пути возможна встреча — она останавливает партию там, где случилась.<template v-if="fog"> Карта открывается по мере пути: видны места, где партия была, и дороги от них до ближайших городов и развилок.</template></HintTip></h2>
        <p>Партия: <b>{{ current?.name ?? '—' }}</b></p>
        <template v-if="roadFirst">
          <p class="small" style="color:var(--note)">В пути встреча — пока она не разыграна, дальше не пройти.</p>
          <button class="primary" @click="toEncounter">К встрече</button>
        </template>
        <template v-else>
          <p v-if="current?.locationId && store.game?.ruined?.includes(current.locationId)" class="small muted">{{ idx.locationById.get(current.locationId)?.name }}: этого места больше нет — войти некуда.</p>
          <button v-else-if="current?.locationId" class="primary" @click="enter(current.locationId)">Войти: {{ idx.locationById.get(current.locationId)?.name }}</button>
          <p v-else-if="!journey" class="small muted">Партия на дороге. Выберите на карте, куда идти: город или крест.</p>
          <template v-if="journey">
            <p class="small muted" style="margin-top:.6rem">Партия шла сюда: <b>{{ journey.name }}</b> — ещё {{ journey.days }} {{ plural(journey.days, 'день', 'дня', 'дней') }} пути.</p>
            <button :class="{ primary: !current?.locationId }" @click="go(journey.id)">Продолжить путь</button>
          </template>
        </template>
      </div>
      <div class="card map-route-card" v-if="selected && selected.id !== current?.id">
        <h3>{{ selected.name }}<span v-if="chapter" class="small muted" style="font-family:var(--font);margin-left:.4rem">глава «{{ chapter }}»</span></h3>
        <p v-if="route">Путь: {{ route.days }} {{ plural(route.days, 'клетка', 'клетки', 'клеток') }}, <b>{{ days }} {{ plural(days, 'день', 'дня', 'дней') }}</b><span v-if="how"> ({{ how }})</span>.</p>
        <p v-else class="muted">Дороги туда нет.</p>
        <button class="primary" :disabled="!route || roadFirst" @click="go()">Отправиться</button>
      </div>
      <!-- ведущий с инструментами выбирает встречу сам; игрокам она открывается без номеров -->
      <div class="card" v-if="!fog && store.game?.pendingRoad.length">
        <h3>Встречи в пути</h3>
        <p class="small muted">Параграфы главы «Дорога»:</p>
        <div class="row">
          <button v-for="(n, i) in store.game.pendingRoad" :key="i" @click="router.push({ path: '/location/doroga', query: { p: n } })">Дорога {{ n }}</button>
        </div>
      </div>
      <!-- телефон: выбранный путь — плашкой над нижней панелью -->
      <div v-if="selected && selected.id !== current?.id" class="map-action">
        <div class="grow"><b>{{ selected.name }}</b><span v-if="chapter" class="small muted"> · «{{ chapter }}»</span><div class="small muted">{{ route ? `${days} ${plural(days, 'день', 'дня', 'дней')} пути${how ? `, ${how}` : ''}` : 'дороги туда нет' }}</div></div>
        <button class="ghost icon" aria-label="Отменить выбор" @click="selectedId = null">✕</button>
        <button class="primary" :disabled="!route || roadFirst" @click="go()">Отправиться</button>
      </div>
      <!-- телефон: встреча в пути и прерванный путь — той же плашкой, карточка с ними ниже карты -->
      <div v-else-if="roadFirst" class="map-action">
        <div class="grow"><b>В пути встреча</b><div class="small muted">пока она не разыграна, дальше не пройти</div></div>
        <button class="primary" @click="toEncounter">К встрече</button>
      </div>
      <div v-else-if="journey" class="map-action">
        <div class="grow"><b>{{ journey.name }}</b><div class="small muted">ещё {{ journey.days }} {{ plural(journey.days, 'день', 'дня', 'дней') }} пути</div></div>
        <button class="primary" @click="go(journey.id)">Продолжить путь</button>
      </div>
      <!-- описание любой локации из любого места — инструмент ведущего: игроки читают только там, куда дошли -->
      <div v-if="store.gmTools" class="card tight">
        <h3>Локации</h3>
        <div class="row">
          <button v-for="l in idx.data.locations" :key="l.id" class="small" @click="router.push(`/location/${l.id}`)">{{ l.name }}</button>
        </div>
        <p class="small muted" style="margin-top:.4rem">Открыть описание можно из любого места; войти по правилам — с карты.</p>
      </div>
    </div>
  </div>
</template>
