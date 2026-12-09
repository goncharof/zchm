// @vitest-environment jsdom
// Экран боя не падает на призванном существе без статьи в Бестиарии (элементал, призванный монстром).
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import App from '@/App.vue'
import { router } from '@/router'
import { useGameStore } from '@/stores/game'
import { seededRng, setRng } from '@/engine/dice'

afterEach(() => setRng(seededRng(1)))

describe('экран боя', () => {
  it('показывает призванного элементала', async () => {
    localStorage.clear()
    window.scrollTo = () => {}
    const errors: unknown[] = []
    const el = document.createElement('div'); document.body.appendChild(el)
    const app = createApp(App).use(createPinia()).use(router)
    app.config.errorHandler = (e) => errors.push(e)
    app.mount(el)
    const store = useGameStore()
    store.newGame()
    await store.addHero('Конан', 'warrior')
    store.startEncounter([{ monsterId: 'ork', count: 1 }])
    store.combat!.monsters.push({ ...store.combat!.monsters[0], uid: 'mon-el', monsterId: 'elemental', name: 'Земной элементал', summoned: true })
    await router.push('/combat'); await router.isReady(); await nextTick(); await new Promise((r) => setTimeout(r, 20)); await nextTick()
    expect(errors).toEqual([])
    expect(el.innerHTML).toContain('Земной элементал')
    app.unmount()
  })

  it('после боя — итог: опыт каждого героя, жизни «было → стало», сколько противников повержено', async () => {
    localStorage.clear()
    window.scrollTo = () => {}
    const errors: unknown[] = []
    const el = document.createElement('div'); document.body.appendChild(el)
    const app = createApp(App).use(createPinia()).use(router)
    app.config.errorHandler = (e) => errors.push(e)
    app.mount(el)
    const settle = async () => { await nextTick(); await new Promise((r) => setTimeout(r, 20)); await nextTick() }
    const store = useGameStore()
    store.newGame()
    const conan = (await store.addHero('Конан', 'warrior'))!
    const merlin = (await store.addHero('Мерлин', 'mage'))!
    store.startEncounter([{ monsterId: 'ork', count: 1 }])
    // сессия запомнила героев такими, какими они вошли в бой
    expect(store.combat!.before).toEqual({ [conan.uid]: { lives: 20, mana: 0, level: 0 }, [merlin.uid]: { lives: 10, mana: 3, level: 0 } })
    await router.push('/combat'); await router.isReady(); await settle()
    expect(el.textContent).not.toContain('Итог боя')
    // Конан ранен в бою; орку остаётся одна жизнь — следующий удар последний
    store.hero(conan.uid).lives = 14
    store.combat!.monsters[0].lives = 1
    store.toMelee()
    setRng(() => 0.99)
    store.attack(conan.uid, 'unarmed', store.combat!.monsters[0].uid)
    await settle()
    expect(store.combat!.finished).toBe('victory')
    const sum = el.querySelector('.fight-sum')!
    expect(sum.textContent).toContain('Итог боя')
    expect(sum.textContent).toMatch(/повержено 1 из 1/)
    const rows = [...sum.querySelectorAll('.hero-row')].map((r) => r.textContent!.replace(/\s+/g, ' ').trim())
    expect(rows).toHaveLength(2)
    for (const part of ['Конан', '+10 опыта', '♥ 20 → 14']) expect(rows[0]).toContain(part)
    expect(rows[0]).not.toContain('без потерь')
    for (const part of ['Мерлин', 'без опыта', '♥ 10/10', '✦ 3/3', 'без потерь']) expect(rows[1]).toContain(part)
    expect(errors).toEqual([])
    app.unmount()
  })
})
