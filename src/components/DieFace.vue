<script setup lang="ts">
import { computed } from 'vue'

/**
 * Выпавшая грань костяного кубика. к6 — точки, остальные (к18, к3 и любые из формулы) — число на многограннике.
 * Только показывает уже выпавшее значение: бросает движок (src/engine/dice.ts).
 */
const props = withDefaults(defineProps<{ sides: number; value: number; size?: number }>(), { size: 46 })
/** какие из девяти ячеек 3×3 заняты точками */
const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }
const pips = computed(() => (props.sides === 6 ? PIPS[props.value] : undefined))
const label = computed(() => `к${props.sides}: ${props.value}`)
</script>

<template>
  <span v-if="pips" class="die d6" :style="{ '--die': `${size}px` }" role="img" :aria-label="label">
    <i v-for="n in 9" :key="n" :class="{ on: pips.includes(n - 1) }" />
  </span>
  <svg v-else class="die dn" :width="size" :height="size" viewBox="0 0 48 48" role="img" :aria-label="label">
    <polygon class="die-body" points="24,2 44,13 44,35 24,46 4,35 4,13" />
    <path class="die-edges" d="M24 9 39 35H9ZM24 9V2M39 35l5 0M9 35l-5 0M24 9 44 13M24 9 4 13M39 35 24 46M9 35 24 46" />
    <text x="24" :y="value > 99 ? 30 : 31" text-anchor="middle" :font-size="value > 99 ? 10 : value > 9 ? 13.5 : 16">{{ value }}</text>
  </svg>
</template>
