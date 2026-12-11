import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
// шрифты лежат в сборке (игра работает без сети): Inter — интерфейс, Monomakh — заголовки, Old Standard TT — Книга
import '@fontsource/inter/cyrillic-400.css'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/cyrillic-500.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/cyrillic-600.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/cyrillic-700.css'
import '@fontsource/inter/latin-700.css'
import '@fontsource/monomakh/cyrillic-400.css'
import '@fontsource/monomakh/latin-400.css'
import '@fontsource/old-standard-tt/cyrillic-400.css'
import '@fontsource/old-standard-tt/latin-400.css'
import '@fontsource/old-standard-tt/cyrillic-400-italic.css'
import '@fontsource/old-standard-tt/cyrillic-700.css'
import './style.css'
import scrollUrl from './assets/brand/scroll.png'
import { watchForUpdates } from './ui/version'
import { installCrashHandlers } from './ui/crash'
import { useGameStore } from './stores/game'

const app = createApp(App).use(createPinia()).use(router)
// ошибка, которую код не ждал, — окно с отчётом; отказ игры, не пойманный экраном, — обычное уведомление
installCrashHandlers(app, (message) => useGameStore().say(message))
app.mount('#app')
// рамка-свиток нужна только на экране локации: запрашиваем её сразу, чтобы она попала в кэш для игры без сети
new Image().src = scrollUrl
watchForUpdates()

// офлайн-режим и установка на телефон (только в сборке)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {})
}
