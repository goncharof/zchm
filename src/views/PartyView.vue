<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { gameData, idx } from '@/data'
import { useGameStore } from '@/stores/game'
import { classArt } from '@/ui/format'
import HeroSheet from '@/components/HeroSheet.vue'

const store = useGameStore()
const router = useRouter()
const name = ref('')
/** форма нового героя раскрыта, пока партия пуста (или пока игрок сам её раскрыл) */
const addOpen = ref(store.heroes.length === 0)
watch(() => store.heroes.length, (n) => { if (!n) addOpen.value = true })
const classId = ref('warrior')
const cls = computed(() => gameData.classes.find((c) => c.id === classId.value)!)
/** класс уже есть у живого героя команды (если повтор классов не разрешён) */
const taken = (id: string) => !store.game?.allowDuplicateClasses && store.heroes.some((h) => !h.status.dead && h.classId === id)
// выбранный класс занят — предложить свободный
watch(() => [store.heroes.length, store.game?.allowDuplicateClasses], () => {
  if (taken(classId.value)) classId.value = gameData.classes.find((c) => !taken(c.id))?.id ?? classId.value
}, { immediate: true })
const canChooseStart = computed(() => !!store.game && store.game.day === 1 && Object.keys(store.game.visited).length === 0 && !store.game.locationId)
const startNodes = computed(() => store.world?.nodes.filter((n) => n.locationId && n.locationId !== 'zamok-chernogo-maga') ?? [])

function add() {
  store.addHero(name.value, classId.value)
  name.value = ''
}
// телефон: переключатель героев вместо длинной ленты листов
const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 900px)') : null
const narrow = ref(!!mq?.matches)
const onMq = (e: MediaQueryListEvent) => { narrow.value = e.matches }
onMounted(() => mq?.addEventListener?.('change', onMq))
onBeforeUnmount(() => mq?.removeEventListener?.('change', onMq))
const shown = ref<string>('')
watch(() => store.heroes.map((h) => h.uid).join(), () => {
  if (shown.value === 'all' || store.heroes.some((h) => h.uid === shown.value)) return
  // свой герой — его лист; в сети без своего героя — все листы, чтобы было из кого выбрать («Взять героя»)
  const mine = store.heroes.find((h) => store.isMine(h.uid))
  shown.value = mine?.uid ?? (store.online ? 'all' : store.heroes[0]?.uid ?? '')
}, { immediate: true })
const visibleHeroes = computed(() => (!narrow.value || shown.value === 'all' ? store.heroes : store.heroes.filter((h) => h.uid === shown.value)))
</script>

<template>
  <div class="row between" style="margin-bottom:.6rem">
      <h1>Партия</h1>
      <div class="row">
        <label v-if="store.game && !store.online" class="switch-row" title="Текст параграфов скрыт — его читает живой ведущий"><input type="checkbox" class="switch" :checked="store.game.gmMode" @change="store.toggleGm()" /> режим ведущего</label>
        <button v-if="store.heroes.length" @click="router.push('/shop')">Лавка<span class="hide-phone"> (снаряжение)</span></button>
        <!-- на телефоне «Карта» есть в нижней панели -->
        <button v-if="store.heroes.length" class="hide-phone" @click="router.push('/map')">На карту</button>
      </div>
  </div>
  <div class="card">
    <div v-if="canChooseStart && startNodes.length && store.game" class="row">
      <label>Стартовая точка</label>
      <select :value="store.game.worldNodeId" @change="store.setStart(($event.target as HTMLSelectElement).value)"><option v-for="n in startNodes" :key="n.id" :value="n.id">{{ n.name }}</option></select>
    </div>
    <details class="add-hero" :open="addOpen" @toggle="addOpen = ($event.target as HTMLDetailsElement).open">
    <summary>Добавить героя</summary>
    <div class="row" style="align-items:flex-end;margin-top:.5rem">
      <div><label>Имя героя</label><br /><input v-model="name" placeholder="Например, Конан" @keyup.enter="add" /></div>
      <div><label>Класс</label><br />
        <select v-model="classId"><option v-for="c in gameData.classes" :key="c.id" :value="c.id" :disabled="taken(c.id)">{{ c.name }}{{ taken(c.id) ? ' — уже в команде' : '' }}</option></select>
      </div>
      <button class="primary" :disabled="taken(classId)" @click="add">Добавить в партию</button>
      <label v-if="store.game && (!store.online || store.room?.me.isHost)" class="switch-row" title="По правилам этой версии в одной команде классы не повторяются">
        <input type="checkbox" class="switch" :checked="!!store.game.allowDuplicateClasses" @change="store.setAllowDuplicateClasses(!store.game.allowDuplicateClasses)" /> разрешить повтор классов
      </label>
    </div>
    <p class="small muted" style="margin-top:.6rem"><b>{{ cls.name }}.</b> {{ cls.description }} <i>Оружие: {{ cls.weaponRule }}. Метательное: {{ cls.rangedRule }}.</i>
      Жизни на старте {{ cls.levels[0].lives }}<template v-if="cls.levels[0].mana">, мана {{ cls.levels[0].mana }}</template>; 1-й уровень с {{ cls.levels[1].xp }} очков опыта.</p>
    </details>
  </div>
  <div v-if="store.game?.companions.length" class="card">
    <h2>Спутники</h2>
    <table class="list stack">
      <tbody>
        <tr v-for="c in store.game.companions" :key="c.uid">
          <td data-label="Спутник"><b>{{ c.name }}</b> <span class="small muted">ур. {{ idx.monster(c.monsterId).level }} · защита {{ idx.monster(c.monsterId).defense }}</span></td>
          <td data-label="Жизни">{{ c.lives }}/{{ c.maxLives }}</td>
          <td data-label="Осталось боёв">{{ c.battlesLeft }}</td>
          <td style="text-align:right"><button class="small" @click="store.dismissCompanion(c.uid)">Отпустить</button></td>
        </tr>
      </tbody>
    </table>
    <p class="small muted">Спутники сражаются на стороне партии оговорённое число боёв, их отыгрывает движок (стр. 16 Инструкции).</p>
  </div>
  <p v-if="store.online && store.heroes.some(h => !store.ownerOf(h.uid))" class="card tight small">Нажмите «Взять героя» у того, кем будете играть, или создайте своего. Пока у героя нет игрока, им может управлять любой.</p>
  <div v-if="!store.heroes.length" class="card empty">Добавьте героев. У каждого 40 монет, характеристики на старте равны нулю.</div>
  <!-- телефон: один лист героя за раз, переключатель сверху -->
  <div v-if="narrow && store.heroes.length > 1" class="hero-switch" role="tablist" aria-label="Герой">
    <button v-for="h in store.heroes" :key="h.uid" role="tab" :aria-selected="shown === h.uid" :class="{ active: shown === h.uid, down: h.status.dead }" @click="shown = h.uid"><img :src="classArt(h.classId)" alt="" />{{ h.name }}</button>
    <button role="tab" :aria-selected="shown === 'all'" :class="{ active: shown === 'all' }" @click="shown = 'all'">Все</button>
  </div>
  <div class="sheets"><HeroSheet v-for="h in visibleHeroes" :key="h.uid" :hero="h" /></div>
</template>
