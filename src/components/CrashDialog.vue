<script setup lang="ts">
// Окно «Что-то сломалось»: первая за загрузку страницы ошибка, которую код не ждал (src/ui/crash.ts).
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { TriangleAlert } from 'lucide-vue-next'
import { useGameStore } from '@/stores/game'
import { crash, crashReport } from '@/ui/crash'

const store = useGameStore()
const route = useRoute()
const copied = ref(false)
const report = computed(() => (crash.value ? crashReport(crash.value, { build: __BUILD_ID__, route: route.fullPath, agent: navigator.userAgent, online: store.online, game: store.game }) : ''))

function reload() { location.reload() }
async function copy() {
  try {
    await navigator.clipboard.writeText(report.value)
    copied.value = true
  } catch {
    // буфер обмена недоступен (старый браузер, нет разрешения) — отчёт виден ниже, его можно выделить
    copied.value = false
    shown.value = true
  }
}
/** показать отчёт целиком: чтобы прочитать или выделить руками */
const shown = ref(false)
</script>

<template>
  <div v-if="crash" class="modal-back crash-back">
    <div class="modal crash" role="alertdialog" aria-modal="true" aria-labelledby="crash-title" style="max-width:540px">
      <h3 id="crash-title"><TriangleAlert :size="20" aria-hidden="true" /> Что-то сломалось</h3>
      <p v-if="crash.chunk">Не загрузилась часть игры: пропала сеть или вышла новая версия. Обновите страницу — партия сохраняется сама.</p>
      <p v-else>В игре случилась ошибка. Партия сохраняется сама: обновите страницу и продолжайте. Если ошибка повторится, пришлите отчёт — так её можно будет найти и исправить.</p>
      <p class="crash-text small">{{ crash.message }}</p>
      <div class="row">
        <button class="primary" @click="reload">Обновить страницу</button>
        <button v-if="!crash.chunk" @click="copy">{{ copied ? 'Скопировано' : 'Скопировать отчёт' }}</button>
        <button class="ghost" @click="crash = null">Продолжить без обновления</button>
      </div>
      <button v-if="!crash.chunk" class="small ghost crash-more" :aria-expanded="shown" @click="shown = !shown">{{ shown ? 'Скрыть отчёт' : 'Что в отчёте' }}</button>
      <pre v-if="shown && !crash.chunk" class="crash-report small">{{ report }}</pre>
    </div>
  </div>
</template>
