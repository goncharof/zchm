// @vitest-environment jsdom
// Окно «Настройки игры»: открывается из шапки, переключатель меняет правило партии через команду, а справка «Правила»
// и подсказка «нужно N+» в бою говорят о правилах, по которым идёт эта партия.
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import App from '@/App.vue'
import { router } from '@/router'
import { useGameStore } from '@/stores/game'
import { seededRng, setRng } from '@/engine/dice'
import { settingsOpen } from '@/ui/dialogs'

afterEach(() => { setRng(seededRng(1)); settingsOpen.value = false })

const settle = async () => { await nextTick(); await new Promise((r) => setTimeout(r, 20)); await nextTick() }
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
const rule = (el: HTMLElement) => [...el.querySelectorAll<HTMLLabelElement>('.setting label')].find((l) => l.textContent?.includes('18 на кубике попадает всегда'))!.querySelector('input')!

describe('окно «Настройки игры»', () => {
  it('открывается из шапки; правило включено по умолчанию, выключается переключателем и остаётся в новой партии', async () => {
    const { app, el, errors, store } = mount()
    await store.quickStart()
    await router.push('/rules'); await router.isReady(); await settle()
    expect(el.textContent).toContain('Выпало 18 — попадание при любой защите')
    el.querySelector<HTMLButtonElement>('button[aria-label="Настройки игры"]')!.click()
    await settle()
    expect(el.querySelector('[role="dialog"][aria-label="Настройки игры"]')).toBeTruthy()
    expect(rule(el).checked).toBe(true)
    rule(el).dispatchEvent(new Event('change'))
    await settle()
    expect(store.game!.rules).toEqual({ topRollHits: false })
    expect(rule(el).checked).toBe(false)
    expect(store.game!.log.at(-1)!.text).toBe('Настройки игры: «18 на кубике попадает всегда» — выключено.')
    // справка говорит о правилах этой партии
    expect(el.textContent).toContain('по герою с защитой 19 и выше монстры обычным ударом не попадают')
    await store.quickStart()
    expect(store.game!.rules).toEqual({ topRollHits: false })
    expect(errors).toEqual([])
    app.unmount()
  })

  it('в окне три правила; справка «Правила» говорит, какие из них выключены', async () => {
    const { app, el, errors, store } = mount()
    await store.quickStart()
    await router.push('/rules'); await router.isReady(); await settle()
    expect(el.textContent).toContain('Бегство и поражение дороги не открывают')
    expect(el.textContent).toContain('Сбежал хоть один — он выносит с поля боя')
    el.querySelector<HTMLButtonElement>('button[aria-label="Настройки игры"]')!.click()
    await settle()
    const titles = [...el.querySelectorAll('.setting label')].map((l) => l.textContent!.trim())
    expect(titles.slice(0, 3)).toEqual(['18 на кубике попадает всегда', 'Мимо напавших не пройти', 'Проигранный бой губит партию'])
    const sw = (title: string) => [...el.querySelectorAll<HTMLLabelElement>('.setting label')].find((l) => l.textContent?.includes(title))!.querySelector('input')!
    for (const t of titles.slice(1, 3)) { expect(sw(t).checked).toBe(true); sw(t).dispatchEvent(new Event('change')); await settle() }
    expect(store.game!.rules).toEqual({ guardsBar: false, defeatKills: false })
    expect(el.textContent).toContain('Бегство и поражение дорогу открывают')
    expect(el.textContent).toContain('их никто не добивает')
    expect(el.textContent).not.toContain('Сбежал хоть один — он выносит с поля боя')
    expect(errors).toEqual([])
    app.unmount()
  })

  it('в бою подсказка не просит больше 18, пока правило включено', async () => {
    const { app, el, errors, store } = mount()
    await store.quickStart()
    await store.startEncounter([{ monsterId: 'gubitel', count: 1 }], '/map')
    await store.toMelee()
    await router.push('/combat'); await router.isReady(); await settle()
    expect(el.textContent).toContain('нужно 18+')
    expect(el.textContent).not.toContain('нужно 19+')
    await store.setRule('topRollHits', false)
    await settle()
    expect(el.textContent).toContain('нужно 19+')
    expect(errors).toEqual([])
    app.unmount()
  })
})
