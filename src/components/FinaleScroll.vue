<script setup lang="ts">
/** Конец игры — на свитке с вензелем: победа над Чёрным магом или гибель партии */
defineProps<{ title: string; tone: 'victory' | 'defeat' }>()
</script>

<template>
  <div class="paragraph-text finale" :class="tone" role="status">
    <h2>{{ title }}</h2>
    <p><slot /></p>
    <div class="flourish" aria-hidden="true" />
  </div>
</template>
