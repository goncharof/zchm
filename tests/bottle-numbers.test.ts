// @vitest-environment jsdom
// Номер бутылки — пометка ведущего: игрок не видит его ни в тексте параграфа, ни на кнопках (Инструкция, стр. 16).
import { describe, expect, it } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import App from '@/App.vue'
import { router } from '@/router'
import { gameData } from '@/data'
import { allNodes, nodeText, paragraphTree, playerText } from '@/game/tree'
import { useGameStore } from '@/stores/game'

const flush = async () => { await nextTick(); await new Promise((r) => setTimeout(r, 20)); await nextTick() }

describe('текст книги для игрока', () => {
  it('номер снимается, слова книги остаются', () => {
    // книга назвала бутылку словом — пометка просто уходит
    expect(playerText('Трактирщик предлагает бутылку (5) за 15 монет. У него целых 4 таких бутылки.')).toBe('Трактирщик предлагает бутылку за 15 монет. У него целых 4 таких бутылки.')
    expect(playerText('Побелевшие пальцы сжимают 2 бутылки (5), (4).')).toBe('Побелевшие пальцы сжимают 2 бутылки.')
    expect(playerText('На столе 2 бутылки ((2), (2)) и куча денег (124 монеты).')).toBe('На столе 2 бутылки и куча денег (124 монеты).')
    expect(playerText('На пыльном полу комнаты стоят две бутылки: (5), (5).')).toBe('На пыльном полу комнаты стоят две бутылки.')
    expect(playerText('Дает вам сразу 2 бутылки (2) и (3), говорит: “Ну ладно, мне пора”.')).toBe('Дает вам сразу 2 бутылки, говорит: “Ну ладно, мне пора”.')
    expect(playerText('продает бутылки (4) за 5 монет (у него 4 бутылки) и (5) за 10 монет (у него 2 бутылки).')).toBe('продает бутылки за 5 монет (у него 4 бутылки) и за 10 монет (у него 2 бутылки).')
    // бутылка обозначена одним номером — на его месте «(бутылка)», несколько подряд — числом
    expect(playerText('он дарит вам (6) и свиток с заклинанием мага 5 уровня.')).toBe('он дарит вам (бутылка) и свиток с заклинанием мага 5 уровня.')
    expect(playerText('В ларце вы можете найти (6), (6), артефакт.')).toBe('В ларце вы можете найти (2 бутылки), артефакт.')
    expect(playerText('Предлагает бутылку за 5 монет: (6), (2), (4), (3), (5), (5).')).toBe('Предлагает бутылку за 5 монет: (6 бутылок).')
    // слово «бутылка» в другой части фразы или в прошлой фразе пометке не хозяин
    expect(playerText('отбирает бутылку, говорит, что пошутил и дает вам (5).')).toBe('отбирает бутылку, говорит, что пошутил и дает вам (бутылка).')
    expect(playerText('Пьет бутылку. Дарит (5).')).toBe('Пьет бутылку. Дарит (бутылка).')
    // прочие скобки книги не трогаются
    expect(playerText('куча денег (124 монеты), удар (-1 жизнь), комната (локация 41)')).toBe('куча денег (124 монеты), удар (-1 жизнь), комната (локация 41)')
  })

  it('во всей Книге Жизни игроку не остаётся ни одного номера бутылки и ни одной оборванной фразы', () => {
    let changed = 0
    for (const l of gameData.locations) for (const p of l.paragraphs) for (const n of allNodes(paragraphTree(p))) {
      for (const raw of [nodeText(n), n.label ?? '', n.teaser ?? '']) {
        const out = playerText(raw)
        if (out !== raw) changed++
        expect(out, `${l.id} § ${p.n}`).not.toMatch(/\([1-6]\)/)
        // после снятой пометки не остаётся пустых скобок, двоеточия перед точкой, пробела перед знаком
        if (!/\(\s*\)|:\s*[.,]|\s[,.]|,\s*,/.test(raw)) expect(out, `${l.id} § ${p.n}`).not.toMatch(/\(\s*\)|:\s*[.,]|\s[,.]|,\s*,/)
      }
    }
    expect(changed).toBeGreaterThan(100)
  })
})

describe('параграф с бутылками на экране', () => {
  it('игрок видит бутылки без номеров, ведущий — как в книге', async () => {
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
    await store.enterLocation('mertvyy-gorod')
    await router.push({ path: '/location/mertvyy-gorod', query: { p: 28 } }); await router.isReady(); await flush()
    const card = () => el.querySelector('.loc-text')!
    const buttons = () => [...card().querySelectorAll('button')].map((b) => b.textContent?.trim())
    expect(card().textContent).toContain('Побелевшие пальцы сжимают 2 бутылки.')
    expect(card().textContent).not.toMatch(/\([1-6]\)/)
    expect(buttons()).toEqual(expect.arrayContaining(['Взять первую бутылку', 'Взять вторую бутылку']))
    // взятая бутылка — без этикетки и в мешке, и в журнале
    ;[...card().querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Взять первую бутылку')!.click(); await flush()
    expect(store.heroes[0].inventory.map((e) => [e.kind, e.identified])).toEqual([['bottle', false]])
    expect(store.game!.log.map((x) => x.text).join(' ')).not.toMatch(/\([1-6]\)/)

    // режим ведущего: ведущий читает книгу как есть
    store.toggleGm(); await flush()
    ;[...card().querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Показать текст')!.click(); await flush()
    expect(card().textContent).toContain('сжимают 2 бутылки (5), (4).')
    expect(buttons()).toEqual(expect.arrayContaining(['Взять бутылку (5)', 'Взять бутылку (4)']))
    expect(errors).toEqual([])
    app.unmount()
  })
})
