<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { DoorOpen, Footprints, LogIn, Swords } from 'lucide-vue-next'
import { idx } from '@/data'
import type { EncounterSpec } from '@/engine/combat'
import { isYard, roomOf, secretKey } from '@/engine/plans'
import { paragraphText } from '@/game/book'
import { allNodes, openNodes, paragraphTree } from '@/game/tree'
import { useGameStore } from '@/stores/game'
import BookStages from './BookStages.vue'

/** Книга ведущего — пульт живого ведущего за столом: помещение, где стоит партия, его параграф по этапам с тайными
 *  пометками, все выходы с номерами (и потайные двери), встреча в пути. Ведущий читает сцену игрокам кнопкой, ведёт
 *  партию по плану и применяет механику книги, не уходя на экран локации */
const store = useGameStore()
const router = useRouter()
const loc = computed(() => store.location)
const plan = computed(() => (loc.value ? idx.planById.get(loc.value.id) ?? null : null))
const room = computed(() => (loc.value ? store.game?.room ?? null : null))
/** встреча в пути, которая ждёт партию (глава «Дорога») */
const road = computed(() => (!loc.value ? store.game?.pendingRoad[0] ?? null : null))
const chapter = computed(() => loc.value ?? (road.value != null ? idx.locationById.get('doroga') ?? null : null))
const n = computed(() => (loc.value ? room.value : road.value))
const paragraph = computed(() => (n.value != null && n.value > 0 ? chapter.value?.paragraphs.find((p) => p.n === n.value) ?? null : null))
const visited = computed(() => (loc.value ? store.game?.visited[loc.value.id] ?? [] : []))
const alive = computed(() => store.heroes.filter((h) => !h.status.dead))
const heroUid = ref('')
watch(alive, (list) => { if (!list.some((h) => h.uid === heroUid.value)) heroUid.value = list[0]?.uid ?? '' }, { immediate: true })

const cap = (s: string) => (s ? `${s[0].toUpperCase()}${s.slice(1)}` : s)
/** «§ 41» или название места без параграфа */
const roomName = (to: number) => (isYard(to) ? roomOf(plan.value!, to)?.kind ?? 'двор' : `§ ${to}`)
const here = computed(() => {
  if (road.value != null) return `Встреча в пути, § ${road.value}`
  if (!loc.value) return ''
  const r = plan.value ? roomOf(plan.value, room.value) : undefined
  if (room.value == null) return `${loc.value.name}: партия у входа`
  return `${loc.value.name}: ${r ? `${r.kind}${isYard(r.n) ? '' : `, § ${r.n}`}` : `§ ${room.value}`}`
})
/** выходы глазами ведущего: все проходы помещения с номерами; потайная дверь и скрытый путь книги — с пометкой */
const ways = computed(() => {
  const pl = plan.value
  if (!pl || !loc.value) return []
  if (room.value == null) return pl.entrances.map((e) => ({ to: e.to, via: e.via, note: '', seen: visited.value.includes(e.to) }))
  const found = store.game?.secrets ?? []
  return (roomOf(pl, room.value)?.exits ?? []).map((e) => ({
    to: e.to,
    via: e.via === 'проход' ? roomOf(pl, e.to)?.kind ?? 'проход' : e.via,
    note: e.hidden ? 'скрытый путь: туда ведёт текст книги' : e.secret ? (found.includes(secretKey(pl.id, room.value!, e.to)) ? 'найдена' : 'игроки её не видят') : '',
    seen: visited.value.includes(e.to),
  }))
})
/** остальные помещения — для перехода, которого нет на плане (книга переносит партию, ведущий решил иначе) */
const others = computed(() => (loc.value?.paragraphs ?? []).map((p) => p.n).filter((x) => x !== room.value && !ways.value.some((w) => w.to === x)))
const jump = ref('')
watch(jump, (v) => { if (v) { void store.placeIn(Number(v)); jump.value = '' } })
/** противники открытых этапов: по стр. 18 игрокам при встрече называют только уровень и защиту */
const foes = computed(() => {
  const p = paragraph.value
  if (!p || !chapter.value) return []
  const ids = new Set(openNodes(paragraphTree(p), `${chapter.value.id}:${p.n}`, store.game?.claimed ?? []).flatMap((x) => x.hints?.monsters ?? []))
  return [...ids].map((id) => idx.monsterById.get(id)).filter((m) => !!m && !m.special).map((m) => `${m!.name} — ${m!.level} уровень, защита ${m!.defense}`)
})
const staged = computed(() => (paragraph.value ? allNodes(paragraphTree(paragraph.value)).length > 1 : false))
const fighting = computed(() => !!store.combat && !store.combat.finished)
/** место на карте, где стоит партия, — войти в локацию можно отсюда */
const gate = computed(() => (!loc.value && road.value == null && store.worldNode?.locationId ? idx.locationById.get(store.worldNode.locationId) ?? null : null))

function fight(specs: EncounterSpec[], place: string) {
  void store.startEncounter(specs, '/table', place)
  void router.push('/combat')
}
/** по книге монстры нападают сами: бой начат, но экран боя не открывается — ведущий сначала дочитывает сцену */
const ambush = (specs: EncounterSpec[], place: string) => { void store.startEncounter(specs, '/table', place) }
</script>

<template>
  <div class="card gm-book">
    <div class="row between">
      <h3 style="margin:0">Книга ведущего</h3>
      <label v-if="paragraph" class="row small" style="gap:.3rem">Действует
        <select v-model="heroUid" class="small"><option v-for="h in alive" :key="h.uid" :value="h.uid">{{ h.name }}</option></select>
      </label>
    </div>

    <template v-if="!chapter">
      <p class="empty" style="padding:.8rem 0 .4rem">Партия на карте{{ store.worldNode ? `: ${store.worldNode.name}` : '' }}. Книга откроется, когда партия войдёт в локацию или встретит кого-то в пути.</p>
      <div v-if="gate" class="row" style="justify-content:center"><button class="small" @click="store.enterLocation(gate.id)"><LogIn :size="15" aria-hidden="true" />Войти: {{ gate.name }}</button></div>
    </template>

    <template v-else>
      <p class="gm-where"><b>{{ here }}</b><router-link v-if="fighting" class="btn small" to="/combat" style="color:var(--danger)"><Swords :size="15" aria-hidden="true" />Идёт бой</router-link></p>

      <template v-if="paragraph">
        <BookStages :loc="chapter.id" :loc-name="chapter.name" :paragraph="paragraph" :hero-uid="heroUid" @fight="fight" @ambush="ambush" @goto="(to) => store.placeIn(to)" />
        <p v-if="foes.length" class="small muted" style="margin:.6rem 0 0">Игрокам при встрече называют уровень и защиту: {{ foes.join('; ') }}.</p>
        <details v-if="staged" style="margin-top:.6rem"><summary class="small muted">Весь текст параграфа</summary>
          <p class="book-text" style="margin:.4rem 0 0">{{ paragraphText(paragraph) }}</p>
        </details>
        <div v-if="road != null" class="row" style="margin-top:.7rem">
          <button class="small" :disabled="fighting" @click="store.dismissRoad(road)">Встреча разыграна — партия идёт дальше</button>
        </div>
      </template>
      <p v-else-if="loc && room == null" class="small muted" style="margin:.2rem 0 0">Игроки ещё не вошли. Выберите, каким входом идёт партия.</p>
      <p v-else-if="loc" class="small muted" style="margin:.2rem 0 0">{{ cap(roomName(room!)) }}: параграфа здесь нет — событий книги не будет.</p>

      <template v-if="loc && plan">
        <h4 class="gm-sub"><Footprints :size="15" aria-hidden="true" />Куда ведёт партию ведущий</h4>
        <div class="gm-ways">
          <button v-for="w in ways" :key="`${w.to}-${w.via}`" class="small" :class="{ ghost: w.seen }" :disabled="fighting" @click="store.placeIn(w.to)">
            <DoorOpen :size="15" aria-hidden="true" />{{ cap(w.via) }} → {{ roomName(w.to) }}<span v-if="w.note" class="gm-way-note"> · {{ w.note }}</span>
          </button>
          <select v-if="others.length" v-model="jump" class="small" :disabled="fighting" aria-label="Перенести партию в другое помещение">
            <option value="">Другое помещение…</option>
            <option v-for="x in others" :key="x" :value="x">§ {{ x }}{{ visited.includes(x) ? ' · были' : '' }}</option>
          </select>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.gm-where { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; margin: .5rem 0 .6rem; }
.gm-sub { display: flex; align-items: center; gap: .4rem; margin: 1rem 0 .45rem; font-size: .82rem; font-weight: 600; letter-spacing: .02em; color: var(--muted); }
.gm-ways { display: flex; flex-wrap: wrap; gap: .4rem; }
.gm-ways button { text-align: left; }
.gm-way-note { color: var(--note); }
</style>
