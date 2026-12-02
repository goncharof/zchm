<script setup lang="ts">
import { ref } from 'vue'
import { useGameStore } from '@/stores/game'
import { onEscape } from '@/ui/escape'
import DieFace from './DieFace.vue'

/** Лоток кубиков для свободных бросков (ведущему и игрокам) */
const emit = defineEmits<{ close: [] }>()
const store = useGameStore()
onEscape(() => emit('close'))
const formula = ref('3к6')
/** последний бросок — костями на столе; прежние — строками ниже */
interface Throw { id: number; text: string; sides: number; rolls: number[]; mod: string; total: number }
const last = ref<Throw | null>(null)
const history = ref<string[]>([])
/** больше костей в лоток не помещается: остальные — числом */
const SHOWN = 12
let seq = 0
async function rollIt(f: string) {
  const r = await store.rollDice(f)
  if (!r) return
  const mod = f.match(/[+-]\d+$/)?.[0] ?? ''
  const sides = Number(f.toLowerCase().match(/[kк](\d+)/)?.[1] ?? 6)
  const text = `${f} = ${r.total}${r.rolls.length > 1 || mod ? ` (${r.rolls.join(' + ')}${mod})` : ''}`
  if (last.value) history.value = [last.value.text, ...history.value].slice(0, 7)
  last.value = { id: ++seq, text, sides, rolls: r.rolls, mod, total: r.total }
}
</script>

<template>
  <div class="modal-back" @click.self="emit('close')">
    <div class="modal" role="dialog" aria-modal="true" aria-label="Кубики" style="max-width:420px">
      <div class="row between"><h3>Кубики</h3><button class="small" @click="emit('close')">Закрыть</button></div>
      <div class="row" style="margin:.5rem 0">
        <button class="primary" @click="rollIt('1к6')">к6</button>
        <button class="primary" @click="rollIt('1к18')">к18</button>
        <button @click="rollIt('2к6')">2к6</button>
        <button @click="rollIt('1к3')">к3</button>
      </div>
      <div class="row"><input v-model="formula" style="width:8rem" placeholder="3к6+8" aria-label="Формула броска" @keyup.enter="rollIt(formula)" /><button @click="rollIt(formula)">Бросить</button></div>
      <div v-if="last" :key="last.id" class="dice-throw" aria-live="polite" :aria-label="last.text">
        <DieFace v-for="(v, i) in last.rolls.slice(0, SHOWN)" :key="i" :sides="last.sides" :value="v" :size="last.rolls.length > 6 ? 30 : last.rolls.length > 3 ? 38 : 46" :style="{ '--i': i }" />
        <span v-if="last.rolls.length > SHOWN" class="muted small">+ ещё {{ last.rolls.length - SHOWN }}</span>
        <span v-if="last.mod" class="dice-mod">{{ last.mod }}</span>
        <span class="dice-total"><span class="muted">=</span> {{ last.total }}</span>
      </div>
      <div v-if="last" class="small muted" style="margin-top:.35rem">{{ last.text }}</div>
      <div v-if="history.length" class="small" style="margin-top:.5rem;color:var(--faint)">
        <div v-for="(h, i) in history" :key="i">{{ h }}</div>
      </div>
    </div>
  </div>
</template>
