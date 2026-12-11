// Заклинания без механики в одиночной игре: вердикт по книге и Бестиарию пишет в журнал сама сессия — тот же, что в
// сетевой игре произносит сценарный ведущий (src/game/spell-verdicts.ts; ХАУСРУЛЫ — docs/RULES.md, п. 17).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import world from '@/data/world.json'
import { idx } from '@/data'
import type { WorldMap } from '@/types'
import { seededRng, setRng } from '@/engine/dice'
import type { Hero } from '@/engine/model'
import { GameSession, blankGame } from '@/game/session'
import { Room } from '../server/rooms'
import { enablePlans } from './plans-on'

const W = world as unknown as WorldMap
const GOLD = 'zolotoy-gorod'

beforeEach(() => { enablePlans(); setRng(seededRng(4)) })
afterEach(() => { idx.planById.clear(); setRng(seededRng(1)) })

/** Партия на улице Золотого города (§ 40): гнолл поджигает дом — противник виден, бой по кнопке */
function street(s = new GameSession(blankGame(), W)): { s: GameSession; mage: Hero; priest: Hero } {
  s.quickStart()
  s.enterLocation(GOLD)
  s.moveTo(40)
  const mage = s.heroes.find((h) => h.classId === 'mage')!
  const priest = s.heroes.find((h) => h.classId === 'priest')!
  for (const h of [mage, priest]) {
    h.level = 12
    h.maxMana = h.mana = 60
    h.spellbook = idx.data.spells.filter((x) => x.caster === h.classId).map((x) => x.id)
  }
  return { s, mage, priest }
}
/** Что сессия записала в журнал после заклинания (без первой строки — описания самого заклинания) */
function cast(s: GameSession, h: Hero, spellId: string, opts: Parameters<GameSession['cast']>[2] = {}): string {
  const from = s.state.log.length
  const res = s.cast(h.uid, spellId, opts)
  expect(res.ok, `${spellId}: ${s.state.log.at(-1)?.text}`).toBe(true)
  return s.state.log.slice(from).map((e) => e.text).join('\n')
}

describe('заклинания без механики в одиночной игре', () => {
  it('«Чтение силы» и «Чтение эмоций» говорят о том, кто в помещении', () => {
    const { s, priest } = street()
    expect(cast(s, priest, 'priest-chtenie-sily')).toMatch(/Брат Тук читает силу тех, кто здесь:\n• Гнолл: уровень 2, защита 11, жизни \d+/)
    expect(cast(s, priest, 'priest-chtenie-emotsiy')).toMatch(/Брат Тук читает эмоции:\n• Гнолл: злоба и ненависть — нападёт\./)
  })

  it('«Чувство зла» прощупывает соседние помещения по плану — стороной, а не номером', () => {
    const { s, priest } = street()
    const said = cast(s, priest, 'priest-chuvstvo-zla')
    expect(said).toMatch(/Брат Тук прислушивается к злу вокруг\. ХАУСРУЛ: заклинание прощупывает до трёх соседних помещений\./)
    const lines = said.split('\n').filter((l) => l.startsWith('• '))
    expect(lines).toHaveLength(3)
    for (const l of lines) {
      expect(l).toMatch(/^• (?:Впереди|Направо|Налево|Позади)[^:]*: (?:зло — .+|зла не чувствуется)\.$/)
      // номеров непройденных помещений партия не знает
      expect(l).not.toMatch(/§|\d+:/)
    }
  })

  it('тень разведывает одно соседнее помещение, вселение души — до трёх: текст входа без наград', () => {
    const { s, mage } = street()
    const shadow = cast(s, mage, 'mage-ozhivlenie-teni').split('\n').filter((l) => l.startsWith('• '))
    expect(shadow).toHaveLength(1)
    expect(shadow[0].length).toBeGreaterThan(30)
    const soul = cast(s, mage, 'mage-vselenie-dushi')
    expect(soul).toMatch(/вселяется в мёртвое тело и отправляется на разведку/)
    expect(soul.split('\n').filter((l) => l.startsWith('• '))).toHaveLength(3)
    // разведка ничего не отмечает: помещения остаются непройденными
    expect(s.state.visited[GOLD]).toEqual([40])
  })

  it('«Озарение», «Обаяние» и «Невидимая стена» отвечают по сцене', () => {
    const { s, mage, priest } = street()
    expect(cast(s, priest, 'priest-ozarenie')).toMatch(/Боги отвечают Брат Тук:/)
    expect(cast(s, priest, 'priest-obayanie')).toMatch(/действует только на людей, а здесь Гнолл\./)
    expect(cast(s, mage, 'mage-nevidimaya-stena')).toMatch(/Мерлин ставит невидимую стену между партией и Гнолл/)
  })

  it('«Невидимость» вне боя: кого она скрывает и хватит ли этого, чтобы пройти', () => {
    const { s, mage } = street()
    expect(cast(s, mage, 'mage-nevidimost', { targetHeroUid: mage.uid })).toMatch(/Мерлин может пройти мимо Гнолл незамеченным, но Конан, Брат Тук, Бильбо — нет: заметят всю партию/)
  })

  it('«Возврат времени» вне боя: последняя проваленная проверка удачи снова доступна', () => {
    const { s, mage } = street()
    // проверка удачи с исходом на этапе: ищем любую в городе и проваливаем её
    const found = idx.locationById.get(GOLD)!.paragraphs.flatMap((p) => (p.tree?.hints?.luck?.length ? [{ p, id: p.tree.id, target: p.tree.hints.luck[0] }] : []))[0]
    expect(found).toBeTruthy()
    s.placeIn(found.p.n)
    s.bookMark(`${GOLD}:${found.p.n}:${found.id}`, 'fail')
    const said = cast(s, mage, 'mage-vozvrat-vremeni', { targetHeroUid: mage.uid })
    expect(said).toMatch(/Мерлин возвращает время на один шаг: проваленную проверку можно повторить \(ХАУСРУЛ\)\. Снова доступно: «/)
    expect(s.state.claimed).not.toContain(`${GOLD}:${found.p.n}:${found.id}:fail`)
  })

  it('в бою «Чтение силы» называет противников с жизнями; на карте заклинанию не на что опереться', () => {
    const { s, priest } = street()
    s.startEncounter([{ monsterId: 'gnoll', count: 2 }])
    expect(cast(s, priest, 'priest-chtenie-sily')).toMatch(/Брат Тук читает силу противников:\n• Гнолл: уровень 2, защита 11, жизни \d+\/\d+/)
    const m = street()
    m.s.leaveLocation()
    expect(cast(m.s, m.priest, 'priest-ozarenie')).toMatch(/партия не в помещении — заклинанию не на что опереться\. Примените его в помещении локации или при встрече в пути\./)
  })

  it('с ведущим вердикт не пишется: «Режим ведущего» и комнаты со сценарным, ИИ и живым ведущим; комната «по книге» — как одиночная игра', () => {
    const solo = street()
    solo.s.toggleGm()
    expect(cast(solo.s, solo.priest, 'priest-chtenie-sily')).not.toMatch(/читает силу/)
    for (const [gm, writes] of [['script', false], ['ai', false], ['human', false], ['book', true]] as const) {
      const room = new Room('TEST', gm, blankGame(), W)
      const t = street(room.session())
      expect(/читает силу тех, кто здесь/.test(cast(room.session(), t.priest, 'priest-chtenie-sily')), gm).toBe(writes)
    }
  })
})
