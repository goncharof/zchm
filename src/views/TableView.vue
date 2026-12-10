<script setup lang="ts">
import LogPanel from '@/components/LogPanel.vue'
import GmPanel from '@/components/GmPanel.vue'
import GmBook from '@/components/GmBook.vue'
import { idx } from '@/data'
import { roomOf } from '@/engine/plans'
import { computed } from 'vue'
import { Swords } from 'lucide-vue-next'
import { useRouter } from 'vue-router'
import { useGameStore } from '@/stores/game'
import GmChat from '@/components/GmChat.vue'
import OnlinePanel from '@/components/OnlinePanel.vue'
import { roomOpen } from '@/ui/dialogs'

const store = useGameStore()
const router = useRouter()
const base = import.meta.env.BASE_URL
/** живой ведущий — хозяин комнаты: у него пульт и план локации целиком */
const liveGm = computed(() => store.room?.gm === 'human' && !!store.room.me.isHost)
// план целиком — только ведущему: игроки открывают его по мере пути на экране локации
const plan = computed(() => (liveGm.value && store.location?.plan ? base + store.location.plan : null))
/** где на плане стоит партия — кольцо поверх картинки (доли ширины и высоты) */
const spot = computed(() => {
  const pl = store.location ? idx.planById.get(store.location.id) : undefined
  const r = pl ? roomOf(pl, store.game?.room) : undefined
  return r ? { left: `${r.x * 100}%`, top: `${r.y * 100}%` } : null
})
/** у игрока есть свой герой */
const hasHero = computed(() => !!store.room?.me.heroUids.length)
/** боковая колонка: пульт ведущего и журнал; пока в ней пусто, чат занимает всю ширину */
const side = computed(() => liveGm.value || !!store.game?.log.length)
</script>

<template>
  <OnlinePanel v-if="!store.online" />
  <div v-else :class="{ 'cols c21': side }">
    <div>
      <div class="row between" style="margin-bottom:.4rem">
        <h1>За столом</h1>
        <div class="row">
          <router-link v-if="store.combat" class="btn" to="/combat" style="color:var(--danger)"><Swords :size="16" aria-hidden="true" />К бою</router-link>
          <button title="Код и ссылка, игроки, режим ведущего, «Отложить игру»" @click="roomOpen = true">Комната {{ store.room?.code }}</button>
        </div>
      </div>
      <div v-if="!hasHero && !liveGm" class="card tight onboarding">
        <template v-if="store.heroes.length">
          <b>Вы пока без героя.</b> Возьмите свободного героя в разделе «Партия» или создайте своего — тогда сможете ходить в бою и говорить за него.
          <router-link class="btn small" to="/party">Взять героя</router-link>
        </template>
        <template v-else>
          <b>Партия ещё не собрана.</b> {{ store.room?.me.isHost ? 'Нажмите «Быстрый старт» на главной или создайте героев в разделе «Партия».' : 'Подождите, пока хозяин соберёт партию, или создайте своего героя в разделе «Партия».' }}
          <router-link class="btn small" :to="store.room?.me.isHost ? '/' : '/party'">{{ store.room?.me.isHost ? 'На главную' : 'Партия' }}</router-link>
        </template>
      </div>
      <GmBook v-if="liveGm" />
      <GmChat class="table-chat" :height="liveGm ? '44vh' : '62vh'" />
    </div>
    <div v-if="side">
      <GmPanel v-if="liveGm" />
      <div v-if="store.game?.log.length" class="card tight">
        <h3>Журнал игры</h3>
        <LogPanel :entries="store.game.log" :limit="liveGm ? 8 : 14" />
      </div>
      <div v-if="plan" class="card tight"><a class="gm-plan" :href="plan" target="_blank" rel="noopener" title="Открыть план целиком"><img class="plan-img" :src="plan" :alt="store.location?.name" /><i v-if="spot" class="gm-plan-spot" :style="spot" aria-hidden="true" /></a></div>
    </div>
  </div>
  <button v-if="!store.online" class="small" style="margin-top:.5rem" @click="router.push('/')">На главную</button>
</template>

<style scoped>
/* план целиком — только ведущему; кольцо — где стоит партия */
.gm-plan { position: relative; display: block; width: fit-content; margin: 0 auto; }
.gm-plan .plan-img { display: block; max-height: 56vh; margin: 0; }
.gm-plan-spot { position: absolute; width: 22px; height: 22px; margin: -11px 0 0 -11px; border: 3px solid var(--blood-2); border-radius: 50%; box-shadow: 0 0 0 2px rgba(255, 255, 255, .7); pointer-events: none; }
</style>
