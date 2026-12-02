// @vitest-environment jsdom
// Экран лавки: покупку видно в строке товара, двойной щелчок не покупает второй доспех, ошибку можно вернуть.
import { describe, expect, it } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import App from '@/App.vue'
import { router } from '@/router'
import { useGameStore } from '@/stores/game'

const settle = async () => { await nextTick(); await new Promise((r) => setTimeout(r, 20)); await nextTick() }

describe('экран лавки', () => {
  it('двойной щелчок покупает один доспех; он надет, и его можно вернуть', async () => {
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
    await store.addHero('Мерлин', 'mage')
    await router.push('/shop'); await router.isReady(); await settle()
    const tabBtn = (name: string) => [...el.querySelectorAll<HTMLButtonElement>('.tabs button')].find((b) => b.textContent === name)!
    const row = (name: string) => [...el.querySelectorAll('table.shop tbody tr')].find((tr) => tr.querySelector('td b')?.textContent === name)!

    tabBtn('Доспехи').click(); await settle()
    const buy = row('кожаный доспех').querySelector<HTMLButtonElement>('button.buy')!
    buy.click(); buy.click(); await settle()
    const conan = store.heroes[0]
    expect(conan.money).toBe(30)
    expect(conan.inventory.filter((e) => e.ref === 'kozhanyy-dospeh')).toHaveLength(1)
    expect(row('кожаный доспех').textContent).toContain('надето')
    expect(buy.textContent).toContain('Куплено')
    // через секунду кнопка снова продаёт — и говорит, что такой доспех уже есть
    await new Promise((r) => setTimeout(r, 1200)); await nextTick()
    expect(buy.textContent).toContain('Купить ещё')

    const back = [...row('кожаный доспех').querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Вернуть'))!
    back.click(); await settle()
    expect(conan.money).toBe(40)
    expect(conan.inventory).toEqual([])
    expect(row('кожаный доспех').textContent).not.toContain('надето')

    // маг: правило класса словами, чужое оружие — ниже своей строкой
    ;[...el.querySelectorAll<HTMLButtonElement>('.buyers button')][1].click()
    tabBtn('Оружие').click(); await settle()
    expect(el.querySelector('.shop-rule')!.textContent).toContain('Мерлин — маг: оружие — только кинжалы, в одной руке; метательное — только дротики.')
    const names = [...el.querySelectorAll('table.shop tbody tr')].map((tr) => (tr.classList.contains('shop-divider') ? '—' : tr.querySelector('td b')!.textContent))
    expect(names.slice(0, 5)).toEqual(['кинжал', 'кинжал серебряный', 'кинжал золотой', 'дротик', '—'])
    expect(row('меч короткий').classList.contains('unfit')).toBe(true)
    expect(errors).toEqual([])
    app.unmount()
  })
})
