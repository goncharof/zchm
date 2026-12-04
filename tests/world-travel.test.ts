// @vitest-environment jsdom
// Путь по карте: клетка в день, остановка на любом кресте, встреча останавливает партию там, где случилась,
// и не отпускает, пока не разыграна.
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import world from '@/data/world.json'
import type { BookNode, WorldMap } from '@/types'
import { idx } from '@/data'
import { seededRng, setRng } from '@/engine/dice'
import { neighbours, shortestRoute } from '@/engine/world'
import { paragraphTree, unresolved } from '@/game/tree'
import { GameSession, blankGame } from '@/game/session'
import App from '@/App.vue'
import { router } from '@/router'
import { useGameStore } from '@/stores/game'

const W = world as unknown as WorldMap
afterEach(() => setRng(seededRng(1)))
/** кубик дней пути: 6 — встречи нет, 1 — встреча (и первый параграф главы «Дорога») */
const days = (...hits: boolean[]) => { const seq = hits.flatMap((h) => (h ? [0, 0] : [0.99])); let i = 0; setRng(() => seq[i++] ?? 0.99) }
const quiet = () => setRng(() => 0.99)
const cells = (a: string, b: string) => shortestRoute(W, a, b)!.days
const flush = async () => { await nextTick(); await new Promise((r) => setTimeout(r, 20)); await nextTick() }
/** переход на экран: его модуль грузится лениво и на медленной машине не укладывается в пару тиков */
const arrive = async (path: string) => { for (let i = 0; i < 150 && router.currentRoute.value.path !== path; i++) await flush(); await flush() }

describe('карта мира: кресты и развилки', () => {
  it('каждый крест — клетка на дороге, развилка без креста — только поворот', () => {
    const crosses = W.nodes.filter((n) => n.kind === 'cross'), forks = W.nodes.filter((n) => n.kind === 'fork')
    expect(crosses).toHaveLength(43)
    expect(forks).toHaveLength(5)
    for (const n of crosses) expect([2, 3, 4], n.id).toContain(neighbours(W, n.id).length)
    for (const n of forks) expect(neighbours(W, n.id), n.id).toHaveLength(3)
    for (const n of W.nodes) expect(shortestRoute(W, 'zolotoy-gorod', n.id), n.id).not.toBeNull()
    // имя точки дороги — по ближайшим местам в каждую сторону
    expect(W.nodes.find((n) => n.id === 'x-21')!.name).toBe('Дорога: Северный Форт — Золотой Город')
    expect(W.nodes.find((n) => n.id === 'j-gold')!.name).toBe('Развилка: Золотой Город — Упокоище — Рунное Море')
  })

  it('дни пути — клетки: крест и город по дню, развилка без креста дня не стоит', () => {
    expect(cells('zolotoy-gorod', 'severnyy-fort')).toBe(3)
    expect(cells('zolotoy-gorod', 'x-22')).toBe(1)
    expect(cells('krepost-rytsarey', 'severnyy-fort')).toBe(5)
    expect(cells('zolotoy-gorod', 'runnoe-more')).toBe(5)
    expect(cells('j-coast', 'j-hope')).toBe(6)
    expect(cells('zamok-chernogo-maga', 'chernye-peschery')).toBe(4)
    // поворот на Мёртвый Город — развилка без креста: раньше она считалась лишним днём
    expect(cells('chernye-peschery', 'mertvyy-gorod')).toBe(4)
    expect(shortestRoute(W, 'chernye-peschery', 'mertvyy-gorod')!.nodes).toEqual(['chernye-peschery', 'j-west', 'f-west', 'x-04', 'x-05', 'j-dead', 'mertvyy-gorod'])
  })
})

describe('путь по дням', () => {
  it('партия идёт по клетке в день и может остановиться на любом кресте', () => {
    const s = new GameSession(blankGame('zolotoy-gorod'), W)
    s.addHero('Конан', 'warrior')
    quiet()
    s.travelTo('x-21')
    expect([s.state.worldNodeId, s.state.day, s.state.journey]).toEqual(['x-21', 3, undefined])
    expect(s.state.seenNodes).toEqual(['zolotoy-gorod', 'x-22', 'x-21'])
    // на кресте в локацию не войти; на развилку без креста не встать
    expect(() => s.enterLocation('severnyy-fort')).toThrow(/дойдите/)
    expect(() => s.travelTo('f-fort')).toThrow(/развилке/)
    s.travelTo('severnyy-fort')
    expect([s.state.worldNodeId, s.state.day]).toEqual(['severnyy-fort', 4])
    expect(s.state.seenNodes).toContain('f-fort')
  })

  it('встреча останавливает партию на клетке, где случилась; путь можно продолжить', () => {
    const s = new GameSession(blankGame('zolotoy-gorod'), W)
    s.addHero('Конан', 'warrior')
    const first = idx.locationById.get('doroga')!.paragraphs[0].n
    s.state.claimed = [`doroga:${first}:p:fx`, 'zolotoy-gorod:1:p:open']
    days(false, true)
    s.travelTo('severnyy-fort')
    expect([s.state.worldNodeId, s.state.day, s.state.journey]).toEqual(['x-21', 3, 'severnyy-fort'])
    expect(s.state.pendingRoad).toEqual([first])
    // встреча может повториться — прежние отметки на ней сняты, остальные на месте
    expect(s.state.claimed).toEqual(['zolotoy-gorod:1:p:open'])
    expect(s.state.log.at(-1)!.text).toMatch(/Встреча в пути останавливает партию \(Дорога: Северный Форт — Золотой Город\); до цели — «Северный Форт» — ещё 1 клетка/)
    s.dismissRoad(first)
    quiet()
    s.travelTo(s.state.journey!)
    expect([s.state.worldNodeId, s.state.day, s.state.journey]).toEqual(['severnyy-fort', 4, undefined])
  })

  it('верхом — две клетки в день; встреча на подходе к городу пути не обрывает', () => {
    const s = new GameSession(blankGame('zolotoy-gorod'), W)
    const h = s.addHero('Конан', 'warrior')
    s.giveItem(h.uid, 'item', 'kon')
    days(true)
    s.travelTo('runnoe-more')
    // пять клеток верхом — три дня; встреча в первый день застаёт на второй клетке
    expect([s.state.worldNodeId, s.state.day, s.state.journey]).toEqual(['x-24', 2, 'runnoe-more'])
    s.state.pendingRoad = []
    days(false, true)
    s.travelTo('runnoe-more')
    expect([s.state.worldNodeId, s.state.day, s.state.journey]).toEqual(['runnoe-more', 4, undefined])
    expect(s.state.pendingRoad).toHaveLength(1)
    expect(s.state.log.at(-1)!.text).toContain('На подходе — встреча в пути.')
  })
})

describe('встреча не отпускает, пока не разыграна', () => {
  const node = (over: Partial<BookNode>): BookNode => ({ id: 'a', on: 'enter', text: [], ...over })
  it('обязательны нападение, бросок по списку, последствия и опасная проверка удачи', () => {
    const P = 'doroga:1'
    expect(unresolved(node({}), P, [])).toBeNull()
    expect(unresolved(node({ hints: { monsters: ['ork'], attack: true } }), P, [])).toBe('fight')
    expect(unresolved(node({ hints: { monsters: ['ork'], attack: true } }), P, [`${P}:a:fled`])).toBeNull()
    // бой по желанию партии не обязателен
    expect(unresolved(node({ hints: { monsters: ['ork'] } }), P, [])).toBeNull()
    expect(unresolved(node({ dice: { sides: 6 } }), P, [])).toBe('dice')
    expect(unresolved(node({ dice: { sides: 6 } }), P, [`${P}:a:roll=4`])).toBeNull()
    expect(unresolved(node({ effects: [{ lives: -2 }] }), P, [])).toBe('effects')
    expect(unresolved(node({ effects: [{ lives: -2 }] }), P, [`${P}:a:fx`])).toBeNull()
    // вариант, который партия ещё не выбрала, ничего не требует
    expect(unresolved(node({ then: [node({ id: 'b', on: 'choice', effects: [{ lives: -2 }] })] }), P, [])).toBeNull()
    expect(unresolved(node({ then: [node({ id: 'b', on: 'choice', effects: [{ lives: -2 }] })] }), P, [`${P}:b:open`])).toBe('effects')
  })

  it('в книге: от кинжала чёрного эльфа надо увернуться, а единорога можно и не ловить', () => {
    const road = idx.locationById.get('doroga')!
    const tree = (n: number) => paragraphTree(road.paragraphs.find((p) => p.n === n)!)
    expect(unresolved(tree(82), 'doroga:82', [])).toBe('luck')
    // неудача открывает исход с уроном — его тоже надо принять
    expect(unresolved(tree(82), 'doroga:82', ['doroga:82:a:fail'])).toBe('effects')
    expect(unresolved(tree(82), 'doroga:82', ['doroga:82:a:fail', 'doroga:82:b:fx'])).toBeNull()
    expect(unresolved(tree(82), 'doroga:82', ['doroga:82:a:ok'])).toBeNull()
    expect(unresolved(tree(63), 'doroga:63', [])).toBeNull()
  })
})

describe('карта и встреча на экране', () => {
  it('крест выбирается на карте; встреча открывается сама, без номеров, и держит партию до исхода', async () => {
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
    store.world = W
    await router.push('/map'); await router.isReady(); await flush()
    const nodes = (name: string) => [...el.querySelectorAll<HTMLButtonElement>(`.map-node[aria-label="${name}"]`)]
    const node = (name: string) => nodes(name)[0] ?? null
    const button = (text: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim().startsWith(text))
    // развилок-точек на карте нет: игрок видит города и кресты дорог до ближайших городов и развилок
    expect(el.querySelectorAll('.map-node.cross').length).toBeGreaterThan(4)
    expect(node('Развилка: Чёрные Пещеры — Северный Форт — Золотой Город')).toBeNull()
    expect(node('Рунное Море')).toBeNull()

    quiet()
    // два креста между Золотым Городом и Северным Фортом: ближний — в одной клетке
    expect(nodes('Дорога: Северный Форт — Золотой Город')).toHaveLength(2)
    nodes('Дорога: Северный Форт — Золотой Город')[1].click(); await flush()
    expect(el.textContent).toMatch(/Путь: 1 клетка, 1 день/)
    button('Отправиться')!.click(); await flush()
    expect(store.game!.worldNodeId).toBe('x-22')
    expect(el.textContent).toContain('Партия: Дорога: Северный Форт — Золотой Город')
    expect(button('Войти')).toBeUndefined()

    // встреча в пути: § 82, от кинжала надо увернуться
    const pick = idx.locationById.get('doroga')!.paragraphs.findIndex((p) => p.n === 82)
    let i = 0
    setRng(() => (i++ === 0 ? 0 : (pick + 0.5) / idx.locationById.get('doroga')!.paragraphs.length))
    node('Северный Форт')!.click(); await flush()
    button('Отправиться')!.click(); await arrive('/location/doroga')
    expect(router.currentRoute.value.path).toBe('/location/doroga')
    expect(store.game!.pendingRoad).toEqual([82])
    expect([store.game!.worldNodeId, store.game!.journey]).toEqual(['x-21', 'severnyy-fort'])
    expect(el.querySelector('.loc-text h2')!.textContent).toContain('Встреча в пути')
    expect(el.querySelector('.loc-text')!.textContent).not.toContain('§ 82')
    const onward = () => button('Продолжить путь: Северный Форт')!
    expect(onward().disabled).toBe(true)
    expect(el.textContent).toContain('Сначала проверьте удачу.')

    // на карте дальше не пройти, пока встреча не разыграна
    await router.push('/map'); await flush()
    expect(el.textContent).toContain('В пути встреча — пока она не разыграна, дальше не пройти.')
    expect(el.textContent).not.toContain('Дорога 82')
    button('К встрече')!.click(); await arrive('/location/doroga')
    expect(router.currentRoute.value.path).toBe('/location/doroga')

    quiet()
    await store.luckCheck(store.heroes[0].uid, 13, 'doroga:82:a'); await flush()
    expect(onward().disabled).toBe(false)
    onward().click(); await arrive('/map')
    expect(store.game!.pendingRoad).toEqual([])
    expect([store.game!.worldNodeId, store.game!.journey]).toEqual(['severnyy-fort', undefined])
    expect(router.currentRoute.value.path).toBe('/map')
    expect(errors).toEqual([])
    app.unmount()
  })
})
