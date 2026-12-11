// Окно «Что-то сломалось» (src/ui/crash.ts): что считается сбоем, какой сбой показывается, что попадает в отчёт.
import { beforeEach, describe, expect, it } from 'vitest'
import { crash, crashCount, crashReport, reportCrash } from '@/ui/crash'
import { GameError, GameSession, blankGame } from '@/game/session'

beforeEach(() => { crash.value = null; crashCount.value = 0 })

describe('сбой игры', () => {
  it('ошибка, которую код не ждал, запоминается с именем, текстом и началом стека', () => {
    reportCrash(new TypeError("Cannot read properties of undefined (reading 'uid')"), 'интерфейс (click)')
    expect(crash.value).toMatchObject({ message: "TypeError: Cannot read properties of undefined (reading 'uid')", where: 'интерфейс (click)', chunk: false })
    expect(crash.value!.stack.split('\n').length).toBeLessThanOrEqual(14)
    expect(crashCount.value).toBe(1)
  })

  it('окно показывает первый сбой: следующие только считаются', () => {
    reportCrash(new Error('первая'), 'страница')
    reportCrash(new Error('вторая'), 'страница')
    expect(crash.value!.message).toBe('первая')
    expect(crashCount.value).toBe(2)
  })

  it('шум браузера сбоем не считается; строка и объект вместо ошибки — считаются', () => {
    reportCrash(new Error('ResizeObserver loop completed with undelivered notifications.'), 'страница')
    reportCrash('Script error.', 'страница')
    expect(crash.value).toBeNull()
    expect(crashCount.value).toBe(0)
    reportCrash({ code: 7 }, 'фоновая задача')
    expect(crash.value!.message).toBe('{"code":7}')
  })

  it('не загрузилась часть игры — отдельный случай: лечится обновлением страницы', () => {
    reportCrash(new TypeError('Failed to fetch dynamically imported module: https://example.org/assets/MapView-abc.js'), 'фоновая задача')
    expect(crash.value!.chunk).toBe(true)
  })

  it('отказ игры — не TypeError: у него своё имя, по нему обработчик отличает его от сбоя', () => {
    expect(new GameError('Не хватает монет').name).toBe('GameError')
  })

  it('отчёт называет сборку, экран, место партии и бой — без имён героев', () => {
    const s = new GameSession(blankGame(), null)
    s.quickStart()
    s.state.locationId = 'zolotoy-gorod'
    s.state.room = 16
    s.startEncounter([{ monsterId: 'ork', count: 3 }])
    reportCrash(new RangeError('Maximum call stack size exceeded'), 'интерфейс (render)')
    const text = crashReport(crash.value!, { build: 'abc123', route: '/combat', agent: 'TestBrowser/1.0', online: false, game: s.state })
    expect(text).toMatch(/Сборка: abc123/)
    expect(text).toMatch(/Экран: \/combat; игра: одиночная/)
    expect(text).toMatch(/место: zolotoy-gorod, помещение 16/)
    expect(text).toMatch(/герои: warrior 0 ур\., mage 0 ур\., priest 0 ур\., thief 0 ур\./)
    expect(text).toMatch(/бой: раунд 1, ranged, ход heroes, противники ork/)
    expect(text).toMatch(/Ошибка: RangeError: Maximum call stack size exceeded/)
    expect(text).toMatch(/Браузер: TestBrowser\/1\.0/)
    for (const h of s.heroes) expect(text).not.toContain(h.name)
  })

  it('без партии отчёт так и говорит', () => {
    reportCrash(new Error('сбой на главной'), 'страница')
    expect(crashReport(crash.value!, { build: 'x', route: '/', agent: 'a', online: true, game: null })).toMatch(/игра: по сети\nПартия не начата/)
  })
})
