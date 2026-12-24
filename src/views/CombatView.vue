<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { BowArrow, ChevronRight, SlidersHorizontal, Swords } from '@lucide/vue'
import { idx } from '@/data'
import type { Hero, LogEntry } from '@/engine/model'
import { attacksLabel, heroDefense, heroWeapons, isActive } from '@/engine/character'
import { fightLog, toHit } from '@/engine/combat'
import { entryName, salePrice } from '@/engine/inventory'
import type { LootItem } from '@/engine/loot'
import { fleeTarget, ruleOn, TOP_ROLL } from '@/engine/rules'
import { roundsWord } from '@/engine/words'
import { wardName } from '@/engine/spells'
import { useGameStore } from '@/stores/game'
import { attacksStr, classArt, pct, thumb } from '@/ui/format'
import LogPanel from '@/components/LogPanel.vue'
import MonsterPicker from '@/components/MonsterPicker.vue'
import SpellCaster from '@/components/SpellCaster.vue'
import HintTip from '@/components/HintTip.vue'
import DieFace from '@/components/DieFace.vue'

const store = useGameStore()
const router = useRouter()
const base = import.meta.env.BASE_URL
const c = computed(() => store.combat)
const alive = computed(() => c.value?.monsters.filter((m) => !m.dead && !m.fled) ?? [])
const target = ref<string>('')
const picker = ref(false)
const EXTRA: Record<string, string> = { petrify: 'окаменение', freeze: 'оледенение', paralysis: 'паралич', poison: 'яд' }

watch(alive, (list) => { if (!list.find((m) => m.uid === target.value)) target.value = list[0]?.uid ?? '' }, { immediate: true })

// монстры ходят сами (настройка зрителя, хранится в браузере)
const AUTO_KEY = 'zchm.autoMonsters'
const autoMonsters = ref(readAuto())
function readAuto(): boolean { try { return localStorage.getItem(AUTO_KEY) === '1' } catch { return false } }
watch(autoMonsters, (v) => { try { localStorage.setItem(AUTO_KEY, v ? '1' : '0') } catch { /* нет хранилища */ } })
let autoTimer: ReturnType<typeof setTimeout> | null = null
watch(() => [c.value?.turn, c.value?.round, c.value?.finished, autoMonsters.value] as const, ([turn, , finished, auto]) => {
  if (autoTimer) { clearTimeout(autoTimer); autoTimer = null }
  if (auto && turn === 'monsters' && !finished) autoTimer = setTimeout(() => { if (store.combat?.turn === 'monsters' && !store.combat.finished) store.monstersAct() }, 600)
}, { immediate: true })
onBeforeUnmount(() => { if (autoTimer) clearTimeout(autoTimer) })
const targetMonster = computed(() => alive.value.find((m) => m.uid === target.value) ?? null)
type Foe = NonNullable<typeof c.value>['monsters'][number]
/** плитки противников: головы одного чудовища (Гидра) — одной плиткой «головы N/M», удар идёт по первой живой голове */
const foeTiles = computed(() => {
  const out: { key: string; m: Foe; heads?: { alive: number; total: number }; down: boolean; targetUid: string | null; isTarget: boolean }[] = []
  const seen = new Set<string>()
  for (const m of c.value?.monsters ?? []) {
    if (m.groupId) {
      if (seen.has(m.groupId)) continue
      seen.add(m.groupId)
      const heads = (c.value?.monsters ?? []).filter((x) => x.groupId === m.groupId)
      const live = heads.filter((x) => !x.dead && !x.fled)
      const shown = live[0] ?? heads[0]
      out.push({ key: m.groupId, m: shown, heads: { alive: live.length, total: heads.length }, down: !live.length, targetUid: live[0]?.uid ?? null, isTarget: heads.some((x) => x.uid === target.value) })
    } else out.push({ key: m.uid, m, down: m.dead || m.fled, targetUid: m.dead || m.fled ? null : m.uid, isTarget: m.uid === target.value })
  }
  return out
})
/** много противников — плитки поменьше, повергнутые прячутся (на телефоне кнопки героев остаются ближе) */
const manyFoes = computed(() => foeTiles.value.length > 6)
const foeName = (name: string) => name.replace(/, голова \d+$/, '')
/** нажатие на плитку: голова чудовища — сначала бодрствующая, повторное нажатие — следующая голова */
function pickTile(t: { key: string; heads?: unknown; targetUid: string | null }) {
  if (!t.heads) { if (t.targetUid) target.value = t.targetUid; return }
  const heads = (c.value?.monsters ?? []).filter((x) => x.groupId === t.key && !x.dead && !x.fled)
  if (!heads.length) return
  const i = heads.findIndex((x) => x.uid === target.value)
  target.value = i >= 0 ? heads[(i + 1) % heads.length].uid : (heads.find((x) => !x.disabled && !x.petrified) ?? heads[0]).uid
}
const headLabel = (uid: string) => /голова (\d+)$/.exec(c.value?.monsters.find((x) => x.uid === uid)?.name ?? '')?.[1]

// трофеи после победы: забирает выбранный свой живой герой
const takers = computed(() => store.heroes.filter((h) => !h.status.dead && store.canControl(h.uid)).sort((a, b) => Number(store.isMine(b.uid)) - Number(store.isMine(a.uid))))
const taker = ref('')
watch(takers, (list) => { if (!list.some((h) => h.uid === taker.value)) taker.value = list[0]?.uid ?? '' }, { immediate: true })
const lootEntry = (it: LootItem) => ({ uid: it.uid, kind: it.kind, ref: it.ref, qty: 1 })

function canAct(h: Hero) {
  return !!c.value && store.canControl(h.uid) && c.value.turn === 'heroes' && !c.value.finished && !c.value.acted.includes(h.uid) && !c.value.escaped.includes(h.uid) && isActive(h)
}
function heroState(h: Hero) {
  if (!c.value) return ''
  if (h.status.dead) return 'мёртв'
  if (c.value.escaped.includes(h.uid)) return 'сбежал'
  if (h.status.unconscious) return 'без сознания'
  if (h.status.petrified) return 'окаменел'
  if (h.status.paralysis) return `паралич (${h.status.paralysis})`
  if (h.status.freeze) return `обездвижен (${h.status.freeze})`
  if (h.status.charmed) return 'очарован'
  const marks = [h.status.choke ? `задыхается (${h.status.choke})` : '', h.status.cursed ? 'проклят' : ''].filter(Boolean)
  if (c.value.acted.includes(h.uid) && !c.value.finished) marks.unshift('сходил')
  return marks.join(', ')
}
function needRoll(h: Hero, slot: string) {
  if (!targetMonster.value) return ''
  const w = slot === 'unarmed' ? null : heroWeapons(h, idx).find((x) => x.slot === slot) ?? null
  // настройка игры «18 на кубике попадает всегда»: больше 18 на к18 не нужно никогда
  const n = Math.min(toHit(h, w, targetMonster.value, idx), ruleOn(c.value?.rules, 'topRollHits') ? TOP_ROLL : Infinity)
  return n <= 1 || w?.alwaysHits ? 'попадает всегда' : `нужно ${n}+`
}
function weaponReady(w: ReturnType<typeof heroWeapons>[number]) {
  if (!c.value) return false
  if (w.needsAmmo && !w.ammoEntry) return false
  if (c.value.phase === 'ranged') return w.ranged
  if (w.ranged) return !!w.thrown
  return true
}
function weaponWhy(w: ReturnType<typeof heroWeapons>[number]) {
  if (w.needsAmmo && !w.ammoEntry) return 'Нет стрел — купите их в лавке'
  return c.value?.phase === 'ranged' && !w.ranged ? 'Сначала сойдитесь вплотную' : 'Противник вплотную — из лука не выстрелить'
}
/** то же коротко — подписью у оружия, которым сейчас не ударить */
function weaponWait(w: ReturnType<typeof heroWeapons>[number]) {
  if (w.needsAmmo && !w.ammoEntry) return 'нет стрел'
  return c.value?.phase === 'ranged' && !w.ranged ? 'в ближнем бою' : 'не вплотную'
}
function ammoText(w: ReturnType<typeof heroWeapons>[number]) {
  if (w.needsAmmo) return ` · стрел ${w.ammoLeft ?? 0}${w.ammoEntry?.ref === 'elfiyskaya-strela' ? ' (эльф.)' : ''}`
  if (w.thrown && (w.ammoLeft ?? 0) > 1) return ` · ${w.ammoLeft} шт.`
  return ''
}
/** подсказка про клинки — одна на весь бой, а не под каждым героем */
const bladesWait = computed(() => c.value?.phase === 'ranged' && store.heroes.some((h) => canAct(h) && heroWeapons(h, idx).some((w) => !weaponReady(w))))
const result = computed(() => (c.value?.finished === 'victory' ? 'Победа' : c.value?.finished === 'fled' ? 'Отступление' : 'Поражение'))
/** итог оконченного боя: что он принёс и чего стоил каждому герою — опыт, жизни и мана «было → стало», новый уровень
 *  (в журнале это разбросано по строкам ударов) */
const summary = computed(() => {
  const cb = c.value
  if (!cb?.finished) return null
  const rows = store.heroes.map((h) => {
    const was = cb.before?.[h.uid]
    return {
      h,
      xp: cb.xpEarned[h.uid] ?? 0,
      was,
      levelUp: !!was && h.level > was.level,
      state: h.status.dead ? 'погиб' : cb.escaped.includes(h.uid) ? 'сбежал' : h.status.unconscious ? 'без сознания' : h.status.petrified ? 'окаменел' : '',
    }
  })
  const down = foeTiles.value.filter((t) => t.down)
  return { rows, foes: foeTiles.value.length, killed: down.filter((t) => t.m.dead).length, gone: down.filter((t) => !t.m.dead).length, xp: rows.reduce((a, r) => a + r.xp, 0) }
})
// запасные действия боя (автоход, «Закончить ход», «Добавить монстров», «Прервать») — под кнопкой «Ещё»
const extraOpen = ref(false)
/** журнал под боем — только этот бой, а не вся игра с покупками и переходами */
const log = computed(() => fightLog(store.game?.log ?? []))
/** что только что произошло — записи журнала, добавленные последним действием (удар и его урон, ход монстров). На телефоне
 *  журнал ниже героев: исход удара виден в полосе под шапкой, нажатие на неё ведёт к журналу */
const LAST_SHOWN = 3
const recent = ref<LogEntry[]>([])
let logSeen = log.value.length
let logFirst = log.value[0]?.t
watch(() => log.value.length, (n) => {
  // новый бой — журнал начался заново
  if (log.value[0]?.t !== logFirst || n < logSeen) { logFirst = log.value[0]?.t; logSeen = n; recent.value = []; return }
  if (n > logSeen) recent.value = log.value.slice(logSeen)
  logSeen = n
})
const recentShown = computed(() => recent.value.slice(-LAST_SHOWN))
/** выпавшие кубики из строки журнала: «к18 = 7», «к6 = 3»; сумма нескольких кубиков («3к18 = 31») — не грань */
const diceOf = (text: string) => [...text.matchAll(/(?<!\d)к(\d+) = (\d+)/g)].slice(0, 2).map((m) => ({ sides: Number(m[1]), value: Number(m[2]) }))
const logBox = ref<HTMLElement | null>(null)
function toLog() { void nextTick(() => logBox.value?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })) }
/** чем кончится проигранный бой (docs/RULES.md, п. 27): полегли все — партия гибнет (настройка игры; выключена — павшие
 *  остаются без сознания), сбежавший выносит лежащих. С ведущим за столом («Режим ведущего», живой или ИИ-ведущий)
 *  судьбу павших решает он — строки нет */
const fate = computed(() => {
  const cb = c.value
  if (!cb || cb.finished !== 'defeat' || store.game?.gmMode || (store.online && (store.room?.gm === 'human' || store.room?.gm === 'ai'))) return ''
  const fallen = store.heroes.filter((h) => !h.status.dead && h.status.unconscious && !cb.escaped.includes(h.uid))
  if (!fallen.length) return ''
  const carriers = store.heroes.filter((h) => !h.status.dead && cb.escaped.includes(h.uid))
  return carriers.length
    ? `${carriers.map((h) => h.name).join(', ')}: ${carriers.length > 1 ? 'вынесут' : 'вынесет'} с поля боя тех, кто без сознания.`
    : ruleOn(store.game?.rules, 'defeatKills')
      ? 'С поля боя никто не ушёл: помочь лежащим без сознания некому — они погибнут. Исход «проиграли» в книге, если он есть, решит иначе.'
      : 'С поля боя никто не ушёл: герои останутся без сознания — на ноги их поставят лечение или отдых в трактире.'
})
function finish() {
  const back = c.value?.returnTo
  store.endCombat()
  router.push(back ?? '/map')
}
function fleeNeed() {
  return fleeTarget(Math.max(1, ...alive.value.map((m) => m.level)))
}
function monsterState(m: NonNullable<typeof c.value>['monsters'][number]) {
  const out: string[] = []
  if (m.dead) out.push('убит'); else if (m.fled) out.push('выбыл')
  if (m.petrified) out.push('окаменел')
  if (m.disabled) out.push(`${m.disabledKind === 'sleep' ? 'спит' : m.disabledKind === 'paralysis' ? 'парализован' : m.disabledKind === 'charm' ? 'заворожён' : 'вмёрз'} (${m.disabled})`)
  if (m.cursed) out.push('проклят')
  if (m.held) out.push('удержан'); if (m.choke) out.push(`задыхается (${m.choke})`); if (m.poison) out.push(`отравлен (${m.poison})`)
  if (m.quake) out.push(`землетрясение (${m.quake})`)
  if (m.attackMod) out.push(`атаки ${m.attackMod > 0 ? '+' : ''}${m.attackMod}`); if (m.attackMultiplier !== 1) out.push(`атаки ×${m.attackMultiplier}`)
  if (m.hitMod) out.push(`попадание +${m.hitMod}`); if (m.prayer) out.push('молитва')
  for (const w of m.wards ?? []) out.push(w.kind === 'antimagic' ? `огненный щит${w.rounds > 0 ? ` (${w.rounds})` : ''}` : w.kind === 'crystal' ? `барьер от героев до 2 ур.${w.rounds > 0 ? ` (${w.rounds})` : ''}` : 'отражение магии')
  if (m.summoned) out.push('призван')
  return out.join(', ')
}
</script>

<template>
  <div v-if="!c" class="card">
    <p>Бой не идёт.</p>
    <button v-if="store.gmTools" @click="picker = true">Начать произвольный бой</button>
    <MonsterPicker v-if="picker" @close="picker = false" @start="(s) => { picker = false; store.startEncounter(s) }" />
  </div>
  <template v-else>
    <div class="card combat-bar" :class="c.finished ? `done ${c.finished}` : c.turn">
      <div class="cb-head">
        <div class="cb-round"><span>Раунд</span><b>{{ c.round }}</b></div>
        <div v-if="c.finished" class="cb-result">{{ result }}</div>
        <div v-else class="cb-state">
          <div class="cb-phase" aria-label="Фаза боя">
            <span :class="{ on: c.phase === 'ranged' }">дистанция</span><ChevronRight :size="14" aria-hidden="true" /><span :class="{ on: c.phase !== 'ranged' }">ближний бой</span>
          </div>
          <div class="cb-turn"><i aria-hidden="true" />Ход {{ c.turn === 'heroes' ? 'героев' : 'монстров' }}<span v-if="c.initiative" class="muted"> · инициатива {{ c.initiative.heroes }}:{{ c.initiative.monsters }}</span></div>
        </div>
      </div>
      <div class="cb-actions">
        <button v-if="!c.finished && c.phase === 'ranged'" @click="store.toMelee()"><Swords :size="17" aria-hidden="true" />Сойтись вплотную</button>
        <button v-if="!c.finished && c.turn === 'monsters'" class="primary" @click="store.monstersAct()">Ход монстров</button>
        <button v-if="c.finished" class="primary" @click="finish">Завершить бой</button>
        <button v-if="!c.finished" class="small cb-more" :aria-expanded="extraOpen" @click="extraOpen = !extraOpen"><SlidersHorizontal :size="15" aria-hidden="true" />Ещё</button>
      </div>
      <div v-if="!c.finished && extraOpen" class="cb-extra">
        <label class="switch-row" title="Ход монстров выполняется автоматически"><input v-model="autoMonsters" type="checkbox" class="switch" /> монстры ходят сами</label>
        <button v-if="c.turn === 'heroes'" class="small" title="Оставшиеся герои пропускают ход" @click="store.endHeroesTurn()">Закончить ход героев</button>
        <button v-if="store.gmTools" class="small" @click="picker = true">Добавить монстров</button>
        <button v-if="store.gmTools" class="small danger" @click="store.abortCombat()">Прервать</button>
      </div>
      <p v-if="bladesWait" class="cb-hint">Клинки — после «Сойтись вплотную»; на дистанции стреляют, метают и колдуют.</p>
    </div>
    <MonsterPicker v-if="picker && !c.finished" @close="picker = false" @start="(s) => { picker = false; store.addMonstersToCombat(s) }" />

    <div v-if="summary" class="card tight fight-sum">
      <h3>Итог боя</h3>
      <p class="small muted">{{ roundsWord(c.round) }} · повержено {{ summary.killed }} из {{ summary.foes }}<template v-if="summary.gone"> · выбыло {{ summary.gone }}</template> · опыт партии: {{ summary.xp }}</p>
      <p v-if="fate" class="small fight-fate">{{ fate }}</p>
      <div class="fs-rows">
      <div v-for="r in summary.rows" :key="r.h.uid" class="hero-row" :class="{ 'hero-down': r.h.status.dead }">
        <img :src="classArt(r.h.classId)" alt="" class="portrait small-portrait" />
        <div class="hero-row-name">{{ r.h.name }}<span v-if="r.state">{{ r.state }}</span><span v-if="r.levelUp" class="badge accent">{{ r.h.level }} уровень</span></div>
        <div class="hero-row-side" :class="{ muted: !r.xp }">{{ r.xp ? `+${r.xp} опыта` : 'без опыта' }}</div>
        <div class="fs-line small">
          <span :class="{ lost: r.was && r.h.lives < r.was.lives }"><i class="ic-life">♥</i> <template v-if="r.was && r.was.lives !== r.h.lives">{{ r.was.lives }} → {{ r.h.lives }}</template><template v-else>{{ r.h.lives }}/{{ r.h.maxLives }}<span v-if="r.was" class="muted"> без потерь</span></template></span>
          <span v-if="r.h.maxMana"><i class="ic-mana">✦</i> <template v-if="r.was && r.was.mana !== r.h.mana">{{ r.was.mana }} → {{ r.h.mana }}</template><template v-else>{{ r.h.mana }}/{{ r.h.maxMana }}</template></span>
        </div>
      </div>
      </div>
    </div>

    <div v-if="c.finished === 'victory' && c.loot?.length" class="card tight">
      <h3>Трофеи</h3>
      <p class="small muted">После боя можно обобрать убитых врагов. Что не заберёте до завершения боя, останется на поле.</p>
      <div v-if="takers.length > 1" class="row" style="margin-bottom:.4rem">
        <label>Забирает</label>
        <select v-model="taker"><option v-for="h in takers" :key="h.uid" :value="h.uid">{{ h.name }}</option></select>
      </div>
      <div v-for="it in c.loot" :key="it.uid" class="row between" style="padding:.2rem 0;flex-wrap:nowrap">
        <span style="flex:1;min-width:0">{{ entryName(lootEntry(it), idx) }} <span class="small muted">— {{ it.from }}, в лавке дадут {{ salePrice(lootEntry(it), idx) }}</span></span>
        <button class="small" :disabled="!taker" @click="store.takeLoot(taker, it.uid)">Взять</button>
      </div>
    </div>

    <button v-if="recentShown.length" class="cb-last" aria-label="Последние события боя — к журналу" @click="toLog">
      <span v-if="recent.length > recentShown.length" class="more">… ещё {{ recent.length - recentShown.length }} — в журнале</span>
      <span v-for="(e, i) in recentShown" :key="`${e.t}:${i}:${e.text}`" class="e" :class="e.kind"><DieFace v-for="(d, k) in diceOf(e.text)" :key="k" :sides="d.sides" :value="d.value" :size="22" /><span class="t">{{ e.text }}</span></span>
    </button>
    <span class="sr-only" role="status">{{ recentShown.map((e) => e.text).join(' ') }}</span>

    <div class="combat-grid">
      <div class="cg-foes">
        <h3>Противники <span v-if="!c.finished && alive.length > 1" class="small muted">— нажмите, чтобы выбрать цель</span></h3>
        <div class="foes" :class="{ many: manyFoes }">
        <div v-for="t in foeTiles" :key="t.key" class="card tight foe" :class="{ 'hero-down': t.down, target: t.isTarget }" @click="pickTile(t)">
          <div class="monster-card" v-for="m in [t.m]" :key="m.uid">
            <img v-if="idx.monsterById.get(m.monsterId)?.image" :src="base + thumb(idx.monsterById.get(m.monsterId)!.image)" :alt="m.name" loading="lazy" />
            <div v-else class="foe-ph" :title="m.name" aria-hidden="true">✦</div>
            <div>
              <div class="row between"><b :title="m.name">{{ t.heads ? foeName(m.name) : m.name }}<span v-if="t.isTarget" class="badge accent" style="margin-left:.4rem">цель{{ t.heads && headLabel(target) ? ` · голова ${headLabel(target)}` : '' }}</span></b><span class="small muted">ур. {{ m.level }} · защита {{ m.defense + m.defenseMod }}</span></div>
              <div v-if="t.heads" class="bar" style="margin:.3rem 0" :class="{ danger: t.heads.alive * 2 <= t.heads.total }"><i :style="{ width: pct(t.heads.alive, t.heads.total) }" /></div>
              <div v-else class="bar" style="margin:.3rem 0" :class="{ danger: m.lives * 2 <= m.maxLives }"><i :style="{ width: pct(m.lives, m.maxLives) }" /></div>
              <div v-if="t.heads" class="small muted">головы {{ t.heads.alive }}/{{ t.heads.total }} · защ. {{ m.defense + m.defenseMod }}<template v-if="t.isTarget && headLabel(target)"> · бьём голову {{ headLabel(target) }}</template></div>
              <div v-else class="small muted foe-hp">♥ {{ Math.max(0, m.lives) }}/{{ m.maxLives }} · защ. {{ m.defense + m.defenseMod }}</div>
              <div class="small muted foe-stats">жизни {{ Math.max(0, m.lives) }}/{{ m.maxLives }} · атаки {{ attacksStr(m.attacks) }}<template v-if="m.courage !== null"> · храбрость {{ m.courage }}</template><template v-if="m.mana !== undefined"> · мана {{ m.mana }}</template>
                <template v-if="m.extraAttacks?.length"> · {{ m.extraAttacks.map(e => EXTRA[e.kind] + ' ' + e.threshold).join(', ') }}</template>
                <template v-if="m.spells?.length"> · заклинания: {{ m.spells.join(', ') }}</template>
              </div>
              <div v-if="monsterState(m)" class="small" style="color:var(--note)">{{ monsterState(m) }}</div>
            </div>
          </div>
        </div>
        </div>
        <template v-if="c.allies.length">
          <h3>Союзники</h3>
          <div v-for="a in c.allies" :key="a.uid" class="card tight" :class="{ 'hero-down': a.dead }">
            <div class="row between"><b>{{ a.name }}</b><span class="small muted">защита {{ a.defense }} · атаки {{ a.attacks === 'none' ? 'нет' : a.attacks }}<template v-if="a.rounds > 0"> · {{ roundsWord(a.rounds) }}</template><template v-if="a.dead"> · исчез</template></span></div>
            <div class="bar" style="margin:.3rem 0"><i :style="{ width: pct(a.lives, a.maxLives) }" /></div>
            <div class="small muted">жизни {{ Math.max(0, a.lives) }}/{{ a.maxLives }} · {{ a.companionUid ? `спутник партии, осталось боёв: ${store.game?.companions.find(c => c.uid === a.companionUid)?.battlesLeft ?? '—'}` : `призвал: ${store.heroes.find(h => h.uid === a.ownerUid)?.name ?? '—'}` }}</div>
          </div>
        </template>
      </div>
      <div class="cg-heroes">
        <h3>Герои <HintTip label="Как считается удар">Попадание: к18 + ловкость (меткость для метательного) ≥ защита цели. Урон: таблица атак по к6 + сила.</HintTip></h3>
        <div v-for="h in store.heroes" :key="h.uid" class="card tight fighter" :class="{ ready: canAct(h), 'hero-down': !isActive(h) || c.escaped.includes(h.uid) }">
          <div class="fighter-head">
            <img :src="classArt(h.classId)" alt="" class="portrait small-portrait" />
            <div class="fighter-name"><b>{{ h.name }}</b><span>{{ idx.cls(h.classId).name }} {{ h.level }} · защита {{ heroDefense(h, idx) }}</span></div>
            <span v-if="heroState(h)" class="badge">{{ heroState(h) }}</span>
            <span v-if="(c.extraActions[h.uid] ?? 0) > 0" class="badge accent">+{{ c.extraActions[h.uid] }} действие</span>
          </div>
          <div class="vitals">
            <div class="vital"><span><i class="ic-life">♥</i> {{ h.lives }}/{{ h.maxLives }}</span><div class="bar" :class="{ danger: h.lives * 3 <= h.maxLives }"><i :style="{ width: pct(h.lives, h.maxLives) }" /></div></div>
            <div v-if="h.maxMana" class="vital"><span><i class="ic-mana">✦</i> {{ h.mana }}/{{ h.maxMana }}</span><div class="bar mana"><i :style="{ width: pct(h.mana, h.maxMana) }" /></div></div>
          </div>
          <div v-if="h.buffs.length" class="row small" style="margin-bottom:.3rem"><span v-for="(b, i) in h.buffs" :key="i" class="badge accent" :title="b.stat === 'ward' && b.ward ? wardName(b.ward) : ''">{{ b.source }}<template v-if="b.rounds > 0"> ({{ b.rounds }})</template></span></div>
          <div v-if="canAct(h)" class="row fighter-actions">
            <!-- сначала то, чем можно ударить сейчас; остальное оружие — строкой с причиной -->
            <button v-for="w in heroWeapons(h, idx).filter(weaponReady)" :key="w.slot + w.name" class="small primary attack" :disabled="!targetMonster" :title="needRoll(h, w.slot)" @click="store.attack(h.uid, w.slot, target)"><component :is="w.ranged ? BowArrow : Swords" :size="15" aria-hidden="true" />{{ w.name }} ({{ attacksLabel(w) }}){{ ammoText(w) }} <span class="muted">{{ needRoll(h, w.slot) }}</span></button>
            <span v-for="w in heroWeapons(h, idx).filter((x) => !weaponReady(x))" :key="'wait' + w.slot + w.name" class="attack-wait" :title="weaponWhy(w)"><component :is="w.ranged ? BowArrow : Swords" :size="14" aria-hidden="true" /><b>{{ w.name }}</b> — {{ weaponWait(w) }}</span>
            <button v-if="c.phase !== 'ranged' && !heroWeapons(h, idx).some(w => !w.ranged)" class="small" :disabled="!targetMonster" :title="needRoll(h, 'unarmed')" @click="store.attack(h.uid, 'unarmed', target)">Голыми руками <span class="muted">{{ needRoll(h, 'unarmed') }}</span></button>
            <span class="fighter-rare">
              <button class="small ghost" @click="store.flee(h.uid)" :title="`Нужно выкинуть ${fleeNeed()}+`">Бежать ({{ fleeNeed() }}+)</button>
              <button class="small ghost" @click="store.skip(h.uid)">Пропустить</button>
            </span>
          </div>
          <div v-if="canAct(h) && (h.spellbook.length || h.inventory.some((e) => e.kind === 'scroll'))" style="margin-top:.35rem"><SpellCaster :hero="h" :in-combat="true" :target-uid="target" /></div>
          <div v-if="!canAct(h) && isActive(h) && !c.escaped.includes(h.uid) && c.turn === 'heroes' && !c.finished" class="small muted">{{ store.canControl(h.uid) ? 'ждёт следующего раунда' : `ходит ${store.ownerOf(h.uid) ?? 'другой игрок'}` }}</div>
        </div>
      </div>
      <div ref="logBox" class="cg-log">
        <h3>Журнал</h3>
        <LogPanel :entries="log" :limit="60" />
      </div>
    </div>
  </template>
</template>
