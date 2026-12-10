<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Dices, KeyRound, Megaphone } from 'lucide-vue-next'
import type { BookNode, Paragraph } from '@/types'
import type { EncounterSpec } from '@/engine/combat'
import { idx } from '@/data'
import { canFightHints, choicesClosed, deadlyEffect, diceKey, effectsLabel, gameLimit, gamesPlayed, hasResult, nodeText, openNodes, paragraphTree, playerText, rollOf } from '@/game/tree'
import { useGameStore } from '@/stores/game'
import ParagraphActions from './ParagraphActions.vue'
import DieFace from './DieFace.vue'

/** Параграф по этапам (одиночная игра и живой ведущий): открытые этапы с их действиями и невыбранные варианты.
 *  Исходы боя, проверки удачи и броска по списку открываются сами — по отметкам прохождения в state.claimed */
const props = defineProps<{ loc: string; locName: string; paragraph: Paragraph; heroUid: string }>()
const emit = defineEmits<{ fight: [specs: EncounterSpec[], place: string]; ambush: [specs: EncounterSpec[], place: string]; goto: [n: number] }>()
const store = useGameStore()

const P = computed(() => `${props.loc}:${props.paragraph.n}`)
const tree = computed(() => paragraphTree(props.paragraph))
const claimed = computed(() => store.game?.claimed ?? [])
const open = computed(() => openNodes(tree.value, P.value, claimed.value))
const openIds = computed(() => new Set(open.value.map((n) => n.id)))
/** последний бросок списка «для каждого» (его исходы не открываются этапами, а показываются здесь) */
const repeatRoll = ref<Record<string, number>>({})
/** номер броска «на каждый»: кубик перекатывается заново и при том же выпавшем числе */
const rollSeq = ref(0)
/** этапы, где бой уже начат сам (нападение по книге) — за этот показ параграфа второй раз не начинается */
const ambushed = ref(new Set<string>())
/** этапы, которые живой ведущий уже прочитал игрокам (кнопка «Прочитать игрокам») */
const read = ref(new Set<string>())
watch(P, () => { repeatRoll.value = {}; ambushed.value = new Set(); read.value = new Set() })

const place = (n: BookNode) => `${P.value}:${n.id}`
/** текст книги на экране: игрокам — без номеров бутылок (герои не знают, что в бутылке), ведущему — как в книге */
const say = (t: string | undefined) => (store.gmTools ? t ?? '' : playerText(t ?? ''))
// по книге монстры нападают сами (hints.attack): бой начинается при открытии этапа, пока не выигран и другой бой не идёт
watch([open, () => store.game?.combat], () => {
  const c = store.game?.combat
  if (c && !c.finished) return
  for (const n of open.value) {
    const k = place(n)
    if (!n.hints?.attack || !canFightHints(n.hints) || hasResult(P.value, n.id, claimed.value, 'won') || ambushed.value.has(k)) continue
    ambushed.value = new Set([...ambushed.value, k])
    const specs = (n.hints.monsters ?? []).filter((m) => !idx.monsterById.get(m)?.special).map((monsterId) => ({ monsterId, count: n.hints!.monsterCounts?.[monsterId] ?? 1 }))
    emit('ambush', specs, k)
    return
  }
}, { immediate: true })
function head(n: BookNode): string {
  if (n.on === 'enter') return ''
  const roll = rollOf(n)
  if (roll) return `Выпало ${roll.join(', ')}`
  return n.label ?? ''
}
/** механика этапа: выигранный бой и пройденная проверка не предлагаются снова */
function hints(n: BookNode) {
  let h = n.hints
  if (h && hasResult(P.value, n.id, claimed.value, 'won')) h = { ...h, monsters: [] }
  // ХАУСРУЛ: проверка удачи этапа — одна на партию: неудача так же окончательна, как удача (её исход уже открыт)
  if (h && hasResult(P.value, n.id, claimed.value, 'ok', 'fail')) h = { ...h, luck: [] }
  if (h?.game && gamesPlayed(P.value, n.id, claimed.value) >= gameLimit(n)) h = { ...h, game: undefined }
  return h
}
function choices(n: BookNode): BookNode[] {
  if (choicesClosed(n, openIds.value)) return []
  return (n.then ?? []).filter((c) => c.on === 'choice' && !openIds.value.has(c.id))
}
async function choose(c: BookNode) {
  // последствия выбранного варианта (плата, урон) — сразу; не хватило монет — вариант не открывается
  if (c.effects?.length && !c.effects.some(deadlyEffect)) {
    const lines = await store.bookEffects(place(c), props.heroUid)
    if (!lines) return
    lastEffects.value = { ...lastEffects.value, [c.id]: lines.join(' ') }
  }
  await store.bookMark(place(c), 'open')
  void store.note(`${props.locName}, § ${props.paragraph.n}: ${say(c.label) || 'выбор'}.`)
}
const rolled = (n: BookNode) => {
  const k = claimed.value.find((x) => x.startsWith(`${P.value}:${diceKey(n)}:roll=`))
  return k ? Number(k.slice(k.indexOf('=') + 1)) : null
}
const repeatHit = (n: BookNode) => {
  const r = repeatRoll.value[n.id]
  return r === undefined ? undefined : (n.then ?? []).find((c) => rollOf(c)?.includes(r))
}
async function roll(n: BookNode) {
  const d = n.dice
  if (!d || (!d.repeat && rolled(n) !== null)) return
  const r = await store.rollDie(d.sides, `${props.locName}, § ${props.paragraph.n}`)
  if (r === undefined) return
  // бросок по списку — один раз (иначе перебрасывали бы до награды); список «для каждого» — сколько угодно
  if (d.repeat) { repeatRoll.value = { ...repeatRoll.value, [n.id]: r }; rollSeq.value++; return }
  await store.claim(`${P.value}:${diceKey(n)}:roll=${r}`)
}
const teaser = (n: BookNode) => n.teaser && !hasResult(P.value, n.id, claimed.value, 'won')
/** проверку удачи заменяет (или замок открывает) предмет: у кого он есть */
const passHolder = (n: BookNode) => n.passWith && !hasResult(P.value, n.id, claimed.value, 'ok')
  ? store.heroes.find((h) => !h.status.dead && h.inventory.some((e) => e.kind === 'item' && e.ref === n.passWith)) : undefined
const effectsDone = (n: BookNode) => claimed.value.includes(`${place(n)}:fx`)
/** последствия словами; тайные (слежка) в подпись не попадают — у этапа с одними тайными подписи нет */
const effects = (n: BookNode) => effectsLabel(n.effects)
const lastEffects = ref<Record<string, string>>({})
async function applyEffects(n: BookNode) {
  const lines = await store.bookEffects(place(n), props.heroUid)
  if (lines) lastEffects.value = { ...lastEffects.value, [n.id]: lines.join(' ') }
}
const npcName = (x: string) => idx.monsterById.get(x)?.name ?? x
/** тайные пометки этапа (содержимое сундука, «на самом деле…») — их видит только ведущий */
const secret = (n: BookNode) => (store.gmTools ? n.text.filter((x) => x.gm).map((x) => x.t.trim()).filter(Boolean) : [])
/** живой ведущий в сетевой игре: текст этапа уходит игрокам репликой ведущего — без тайных пометок и номеров бутылок */
const canRead = computed(() => store.online && store.gmTools)
async function readAloud(n: BookNode) {
  if (await store.sendChat(playerText(nodeText(n)), false, true)) read.value = new Set([...read.value, n.id])
}
</script>

<template>
  <div v-for="n in open" :key="n.id" :class="{ stage: n.on !== 'enter' }">
    <div v-if="head(n)" class="stage-head">{{ say(head(n)) }}</div>
    <p v-if="nodeText(n)" class="paragraph-text">{{ say(nodeText(n)) }}</p>
    <div v-if="canRead && nodeText(n)" class="row" style="margin-top:.35rem">
      <button class="small" :class="{ ghost: read.has(n.id) }" @click="readAloud(n)"><component :is="read.has(n.id) ? Check : Megaphone" :size="15" aria-hidden="true" />{{ read.has(n.id) ? 'Прочитано — ещё раз' : 'Прочитать игрокам' }}</button>
    </div>
    <p v-for="(t, i) in secret(n)" :key="`s${i}`" class="gm-secret"><b>Тайное.</b> {{ t }}</p>
    <p v-if="teaser(n)" class="small muted" style="font-style:italic">{{ say(n.teaser) }}</p>
    <div v-if="n.npcs?.length" class="row" style="margin-top:.3rem"><span v-for="x in n.npcs" :key="x" class="badge">{{ npcName(x) }}</span></div>
    <ParagraphActions :hints="hints(n)" :hero-uid="heroUid" :place="place(n)" @fight="(s) => emit('fight', s, place(n))" />
    <div v-if="passHolder(n) || effects(n) || n.goto !== undefined" class="row" style="margin-top:.45rem">
      <button v-if="passHolder(n)" class="small" @click="store.bookMark(place(n), 'ok')"><KeyRound :size="15" aria-hidden="true" />Открыть: {{ idx.itemById.get(n.passWith!)?.name }} ({{ passHolder(n)!.name }})</button>
      <button v-if="effects(n) && !effectsDone(n)" class="small danger" @click="applyEffects(n)">Последствия: {{ effects(n) }}</button>
      <span v-else-if="effects(n)" class="small muted">Последствия применены: {{ lastEffects[n.id] || effects(n) }}</span>
      <button v-if="n.goto !== undefined" class="small" @click="emit('goto', n.goto!)">Перейти в помещение {{ n.goto }} →</button>
    </div>
    <div v-if="n.dice" class="row" style="margin-top:.45rem">
      <button class="small primary" :disabled="!n.dice.repeat && rolled(n) !== null" @click="roll(n)">
        <template v-if="!n.dice.repeat && rolled(n) !== null">Брошено: {{ rolled(n) }}</template>
        <template v-else><Dices :size="15" aria-hidden="true" />Бросить к{{ n.dice.sides }}{{ n.dice.repeat ? ' (на каждый)' : '' }}</template>
      </button>
      <DieFace v-if="!n.dice.repeat && rolled(n) !== null" :sides="n.dice.sides" :value="rolled(n)!" :size="32" />
      <template v-if="n.dice.repeat && repeatRoll[n.id] !== undefined">
        <DieFace :key="rollSeq" :sides="n.dice.sides" :value="repeatRoll[n.id]" :size="32" />
        <span class="small">Выпало <b>{{ repeatRoll[n.id] }}</b>{{ repeatHit(n) ? '' : ': ничего не происходит' }}</span>
      </template>
    </div>
    <div v-if="n.dice?.repeat && repeatHit(n)" class="stage">
      <p v-if="nodeText(repeatHit(n)!) || repeatHit(n)!.label" class="paragraph-text">{{ say(nodeText(repeatHit(n)!) || repeatHit(n)!.label) }}</p>
      <ParagraphActions :hints="repeatHit(n)!.hints" :hero-uid="heroUid" :place="place(repeatHit(n)!)" @fight="(s) => emit('fight', s, place(repeatHit(n)!))" />
    </div>
    <div v-if="choices(n).length" class="stage-choices">
      <button v-for="c in choices(n)" :key="c.id" class="branch-head" @click="choose(c)">▸ {{ say(c.label) }}</button>
    </div>
  </div>
</template>

<style scoped>
.stage { margin: .6rem 0; border-left: 3px solid var(--blood-2); padding-left: .7rem; }
/* выбранная ветка — строка Книги: её шрифтом */
.stage-head { font-family: var(--font-book); font-size: 1.04rem; font-weight: 700; color: var(--ink); margin-bottom: .3rem; }
.stage-choices { display: flex; flex-direction: column; gap: .35rem; margin-top: .6rem; }
/* тайная пометка книги — только ведущему: не на свитке, с жёлтой чертой */
.gm-secret { margin: .45rem 0 0; padding: .4rem .6rem; border-left: 3px solid var(--note); background: rgba(215, 197, 106, .08); font-family: var(--font-book); font-size: 1rem; line-height: 1.5; color: var(--ink); }
.gm-secret b { font-family: var(--font-body, inherit); font-size: .78rem; letter-spacing: .04em; text-transform: uppercase; color: var(--note); }
</style>
