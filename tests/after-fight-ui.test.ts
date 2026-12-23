// @vitest-environment jsdom
// Что игрок видит после проигранного боя и после заклинания вне боя (находки проверки в браузере 2026-12-15):
// погибшая партия попадает на главную к свитку «Партия погибла», а не на экран локации с выходами; исход заклинания
// показан под строкой, где его произнесли.
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import App from '@/App.vue'
import { router } from '@/router'
import { useGameStore } from '@/stores/game'
import { changeLives } from '@/engine/character'
import { checkEnd } from '@/engine/combat'
import { seededRng, setRng } from '@/engine/dice'

afterEach(() => setRng(seededRng(1)))

const settle = async () => { await nextTick(); await new Promise((r) => setTimeout(r, 20)); await nextTick() }
/** переход на экран: его модуль грузится лениво и на медленной машине не укладывается в пару тиков */
const arrive = async (path: string) => { for (let i = 0; i < 150 && router.currentRoute.value.path !== path; i++) await settle(); await settle() }
function mount() {
  localStorage.clear()
  window.scrollTo = () => {}
  const errors: unknown[] = []
  const el = document.createElement('div'); document.body.appendChild(el)
  const app = createApp(App).use(createPinia()).use(router)
  app.config.errorHandler = (e) => errors.push(e)
  app.mount(el)
  return { app, el, errors, store: useGameStore() }
}
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(text))

describe('после проигранного боя', () => {
  it('полегли все: итог боя говорит, чем это кончится, а «Завершить бой» ведёт на главную к свитку «Партия погибла»', async () => {
    const { app, el, errors, store } = mount()
    await store.quickStart()
    await store.enterLocation('zolotoy-gorod')
    await store.moveTo(40)
    await store.startEncounter([{ monsterId: 'ork', count: 3 }], '/location/zolotoy-gorod')
    for (const h of store.heroes) changeLives(h, -h.lives)
    checkEnd(store.combat!, store.heroes)
    expect(store.combat!.finished).toBe('defeat')
    await router.push('/combat'); await router.isReady(); await settle()
    expect(el.textContent).toContain('С поля боя никто не ушёл: помочь лежащим без сознания некому — они погибнут.')
    button(el, 'Завершить бой')!.click()
    await arrive('/')
    expect(store.heroes.every((h) => h.status.dead)).toBe(true)
    expect(router.currentRoute.value.path).toBe('/')
    expect(el.textContent).toContain('Партия погибла')
    // вернуться в игру можно, идти — нет
    await store.moveTo(41)
    expect(store.game!.room).toBe(40)
    expect(store.notice).toMatch(/Партия погибла/)
    expect(errors).toEqual([])
    app.unmount()
  })

  it('сбежал хоть один: итог боя называет, кто вынесет лежащих, и игра продолжается в локации', async () => {
    const { app, el, errors, store } = mount()
    await store.quickStart()
    await store.enterLocation('zolotoy-gorod')
    await store.moveTo(40)
    await store.startEncounter([{ monsterId: 'ork', count: 3 }], '/location/zolotoy-gorod')
    const [first, ...rest] = store.heroes
    store.combat!.escaped.push(first.uid)
    for (const h of rest) changeLives(h, -h.lives)
    checkEnd(store.combat!, store.heroes)
    await router.push('/combat'); await router.isReady(); await settle()
    expect(el.textContent).toContain(`${first.name}: вынесет с поля боя тех, кто без сознания.`)
    button(el, 'Завершить бой')!.click()
    await arrive('/location/zolotoy-gorod')
    expect(store.heroes.some((h) => h.status.dead)).toBe(false)
    expect(router.currentRoute.value.path).toBe('/location/zolotoy-gorod')
    expect(errors).toEqual([])
    app.unmount()
  })
})

describe('заклинание вне боя', () => {
  it('исход виден под строкой заклинания: «Чтение силы» называет того, кто в помещении', async () => {
    const { app, el, errors, store } = mount()
    await store.quickStart()
    await store.enterLocation('zolotoy-gorod')
    await store.moveTo(40)
    const priest = store.heroes.find((h) => h.classId === 'priest')!
    priest.level = 3; priest.maxMana = priest.mana = 12
    priest.spellbook.push('priest-chtenie-sily')
    await router.push('/party'); await router.isReady(); await settle()
    const select = [...el.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.textContent?.includes('Чтение силы')))!
    expect(select).toBeTruthy()
    select.value = 'priest-chtenie-sily'
    select.dispatchEvent(new Event('change'))
    await settle()
    const row = select.closest('.spell-row') as HTMLElement
    button(row, 'Применить')!.click()
    await settle()
    const outcome = row.querySelector('.spell-outcome')
    expect(outcome?.textContent).toContain('Брат Тук читает силу тех, кто здесь:')
    expect(outcome?.textContent).toContain('Гнолл: уровень 2, защита 11')
    // описание заклинания стоит под списком — в исходе оно не повторяется
    expect(outcome?.textContent).not.toContain('Эффект по описанию')
    expect(errors).toEqual([])
    app.unmount()
  })
})
