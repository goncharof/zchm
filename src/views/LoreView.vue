<script setup lang="ts">
import { onMounted, ref } from 'vue'

interface Block { text?: string; verse?: string; sep?: boolean }
interface Chapter { id: string; title: string; page: number; blocks: Block[] }
const chapters = ref<Chapter[]>([])
const current = ref<Chapter | null>(null)
onMounted(async () => {
  const mod = await import('@/data/lore.json')
  chapters.value = (mod.default ?? mod) as unknown as Chapter[]
  current.value = chapters.value[0] ?? null
})
</script>

<template>
  <h1>Книга Сумерек <span class="badge">предыстория мира Тмамрак</span></h1>
  <p class="small muted">Художественный текст Олега Тарасова из коробки игры: хроники эпохи Сумерек и истории крепостей и городов, куда отправится партия.</p>
  <div class="cols side">
    <nav class="card tight toc" aria-label="Содержание">
      <a v-for="c in chapters" :key="c.id" href="#" :class="{ active: current?.id === c.id }" :aria-current="current?.id === c.id ? 'true' : undefined" @click.prevent="current = c">
        <span>{{ c.title }}</span><i aria-hidden="true" /><b :title="`Книга Сумерек, стр. ${c.page}`">{{ c.page }}</b>
      </a>
    </nav>
    <div class="card" v-if="current">
      <h2>{{ current.title }}</h2>
      <template v-for="(b, i) in current.blocks" :key="i">
        <p v-if="b.text" class="book-text">{{ b.text }}</p>
        <p v-else-if="b.verse" class="book-text verse">{{ b.verse }}</p>
        <div v-else class="flourish small" aria-hidden="true" />
      </template>
    </div>
  </div>
</template>
