import { ref } from 'vue'

/** Окна, которые открываются с любого экрана (сами окна — в App.vue): то, что нужно раз за вечер,
 *  не занимает место на игровых экранах */
export const savesOpen = ref(false)
/** комната сетевой игры: код, ссылка, игроки, режим ведущего, «Отложить игру» */
export const roomOpen = ref(false)
/** настройки игры: правила, которые стол выбирает сам, и переключатели партии (GameSettings) */
export const settingsOpen = ref(false)
