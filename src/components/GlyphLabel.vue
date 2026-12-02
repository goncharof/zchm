<script setup lang="ts">
import { computed } from 'vue'
import { glyph } from '@/ui/glyph'

/** Подпись кнопки: эмодзи в её начале рисуется линейным значком (см. src/ui/glyph.ts) */
const props = withDefaults(defineProps<{ label: string; size?: number }>(), { size: 15 })
const g = computed(() => glyph(props.label))
</script>

<template>
  <component :is="g.icon" v-if="g.icon" :size="props.size" aria-hidden="true" />{{ g.text }}
</template>
