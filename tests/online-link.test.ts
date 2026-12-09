// @vitest-environment jsdom
// Сборка без сервера (GitHub Pages, VITE_ONLINE_URL): комнату здесь не создать — карточка «Игра по сети» ведёт на сайт,
// где сервер есть. Раньше форма была и тут, а «Создать комнату» отвечала «Сервер игры недоступен».
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import App from '@/App.vue'
import { router } from '@/router'

const settle = async () => { await nextTick(); await new Promise((r) => setTimeout(r, 20)); await nextTick() }
async function home(path: string) {
  localStorage.clear()
  window.scrollTo = () => {}
  Element.prototype.scrollIntoView = () => {}
  await router.push(path); await router.isReady()
  const el = document.createElement('div'); document.body.appendChild(el)
  const app = createApp(App).use(createPinia()).use(router)
  app.mount(el)
  await settle()
  const card = el.querySelector('#online')!
  const buttons = [...card.querySelectorAll('button')].map((b) => b.textContent?.trim())
  return { app, card, buttons, link: card.querySelector<HTMLAnchorElement>('a.btn') }
}
afterEach(() => vi.unstubAllEnvs())

describe('игра по сети в сборке без сервера', () => {
  it('адрес сервера задан — вместо формы комнаты ссылка на сайт с сервером', async () => {
    vi.stubEnv('VITE_ONLINE_URL', 'https://play.example/')
    const h = await home('/')
    expect(h.link?.getAttribute('href')).toBe('https://play.example/')
    expect(h.link?.textContent).toBe('Открыть игру по сети')
    expect(h.buttons).not.toContain('Создать комнату')
    expect(h.buttons).not.toContain('Войти')
    expect(h.card.textContent).toContain('около минуты')
    h.app.unmount()
  })

  it('приглашение «…#/?room=КОД» уходит на тот же сайт вместе с кодом', async () => {
    vi.stubEnv('VITE_ONLINE_URL', 'https://play.example')
    const h = await home('/?room=abc123')
    expect(h.link?.getAttribute('href')).toBe('https://play.example/#/?room=ABC123')
    expect(h.link?.textContent).toBe('Войти в комнату ABC123')
    h.app.unmount()
  })

  it('адрес не задан (сайт с сервером, dev) — обычная форма комнаты', async () => {
    const h = await home('/')
    expect(h.link).toBeNull()
    expect(h.buttons).toContain('Создать комнату')
    expect(h.buttons).toContain('Войти')
    h.app.unmount()
  })
})
