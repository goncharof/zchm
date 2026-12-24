// Настройки игры — правила, которые стол выбирает сам (RULE_OPTIONS, GameSession.setRule; docs/RULES.md, п. 30).
// Первая — «18 на кубике попадает всегда»: включена по умолчанию, без неё герой с защитой 19 неуязвим для обычных ударов.
import { afterEach, describe, expect, it } from 'vitest'
import { idx } from '@/data'
import { createHero, heroDefense } from '@/engine/character'
import { alliesTurn, heroAttack, makeAlly, monsterAttack, monsterAttackAlly, startCombat } from '@/engine/combat'
import { seededRng, setRng } from '@/engine/dice'
import { RULE_OPTIONS, ruleOn } from '@/engine/rules'
import { COMMANDS, GameSession, blankGame, parseSave } from '@/game/session'

afterEach(() => setRng(seededRng(1)))
/** все кубики — наибольшее: к18 = 18, к6 = 6 */
const top = () => setRng(() => 0.99)
/** к18 = 17 (к6 = 6) */
const seventeen = () => setRng(() => 0.9)
const text = (log: { text: string }[]) => log.map((e) => e.text).join(' ')

/** воин в полном доспехе: защита 19 — обычным броском к18 её не пробить */
function armoured() {
  const w = createHero('Конан', 'warrior', idx)
  w.defenseBonus = 19 - heroDefense(w, idx)
  expect(heroDefense(w, idx)).toBe(19)
  return w
}
const ork = () => startCombat([{ monsterId: 'ork', count: 1 }], idx).state.monsters[0]

describe('настройка игры «18 на кубике попадает всегда»', () => {
  it('включена по умолчанию — и там, где настроек нет вовсе (старое сохранение)', () => {
    expect(RULE_OPTIONS.find((o) => o.id === 'topRollHits')?.default).toBe(true)
    expect(ruleOn(undefined, 'topRollHits')).toBe(true)
    expect(ruleOn({}, 'topRollHits')).toBe(true)
    expect(ruleOn({ topRollHits: false }, 'topRollHits')).toBe(false)
    const old = blankGame()
    delete old.rules
    expect(ruleOn(parseSave(JSON.stringify(old)).rules, 'topRollHits')).toBe(true)
  })

  it('монстр бьёт героя с защитой 19: 18 попадает, 17 — нет', () => {
    const w = armoured()
    top()
    const hit = monsterAttack(ork(), w, idx)
    expect(text(hit)).toContain('к18 = 18 против защиты 19 — попадание: 18 попадает всегда')
    expect(w.lives).toBeLessThan(w.maxLives)
    const w2 = armoured()
    seventeen()
    expect(text(monsterAttack(ork(), w2, idx))).toContain('промах')
    expect(w2.lives).toBe(w2.maxLives)
  })

  it('выключена — по Инструкции: по герою с защитой 19 обычным ударом не попасть и на 18', () => {
    const w = armoured()
    top()
    expect(text(monsterAttack(ork(), w, idx, { topRollHits: false }))).toContain('к18 = 18 против защиты 19 — промах')
    expect(w.lives).toBe(w.maxLives)
  })

  it('обычное попадание записано как раньше: правило называют, только когда попал один кубик', () => {
    const w = createHero('Конан', 'warrior', idx)
    top()
    const log = text(monsterAttack(ork(), w, idx))
    expect(log).toContain(`к18 = 18 ≥ ${heroDefense(w, idx)} — попадание`)
    expect(log).not.toContain('попадает всегда')
  })

  it('герой бьёт Губителя (защита 19) без ловкости: 18 попадает; настройка выключена — промах', () => {
    const fight = (rules?: { topRollHits: boolean }) => {
      const { state } = startCombat([{ monsterId: 'gubitel', count: 1 }], idx)
      state.phase = 'melee'
      if (rules) state.rules = rules
      const w = createHero('Конан', 'warrior', idx)
      top()
      return { out: heroAttack(state, w, [w], 'unarmed', state.monsters[0].uid, idx), m: state.monsters[0] }
    }
    const on = fight()
    expect(on.out.hit).toBe(true)
    expect(text(on.out.log)).toContain('к18 = 18 против защиты 19 — попадание: 18 попадает всегда')
    expect(on.m.lives).toBeLessThan(on.m.maxLives)
    const off = fight({ topRollHits: false })
    expect(off.out.hit).toBe(false)
    expect(text(off.out.log)).toContain('к18 = 18 против защиты 19 — промах')
    expect(off.m.lives).toBe(off.m.maxLives)
  })

  it('союзники: призванное существо попадает по Губителю на 18, и монстр на 18 попадает по существу с защитой 19', () => {
    const fight = (rules?: { topRollHits: boolean }) => {
      const { state } = startCombat([{ monsterId: 'gubitel', count: 1 }], idx)
      if (rules) state.rules = rules
      state.allies.push(makeAlly('h', 'Элементал', 19, '3-3-3-3-3-3', 20))
      return state
    }
    const on = fight()
    top()
    expect(text(alliesTurn(on, idx))).toContain('к18 = 18 против защиты 19 — 18 попадает всегда')
    expect(on.monsters[0].lives).toBeLessThan(on.monsters[0].maxLives)
    const off = fight({ topRollHits: false })
    top()
    expect(text(alliesTurn(off, idx))).toContain('промах')
    expect(off.monsters[0].lives).toBe(off.monsters[0].maxLives)

    const ally = makeAlly('h', 'Элементал', 19, '3-3-3-3-3-3', 20)
    top()
    expect(text(monsterAttackAlly(ork(), ally))).toContain('к18 = 18 против защиты 19 — 18 попадает всегда')
    expect(ally.lives).toBeLessThan(20)
    const safe = makeAlly('h', 'Элементал', 19, '3-3-3-3-3-3', 20)
    top()
    expect(text(monsterAttackAlly(ork(), safe, { topRollHits: false }))).toContain('промах')
    expect(safe.lives).toBe(20)
  })
})

describe('перечень настроек игры', () => {
  it('три правила стола — все включены по умолчанию, и в старом сохранении тоже', () => {
    expect(RULE_OPTIONS.map((o) => [o.id, o.default])).toEqual([['topRollHits', true], ['guardsBar', true], ['defeatKills', true]])
    const old = blankGame()
    delete old.rules
    const rules = parseSave(JSON.stringify(old)).rules
    for (const o of RULE_OPTIONS) expect(ruleOn(rules, o.id), o.id).toBe(true)
    expect(ruleOn({ guardsBar: false }, 'guardsBar')).toBe(false)
    expect(ruleOn({ guardsBar: false }, 'defeatKills')).toBe(true)
  })

  it('настройки не затирают друг друга, каждая пишет в журнал своё название', () => {
    const g = new GameSession(blankGame(), null)
    g.quickStart()
    g.setRule('guardsBar', false)
    expect(g.state.log.at(-1)!.text).toBe('Настройки игры: «Мимо напавших не пройти» — выключено.')
    g.setRule('defeatKills', false)
    expect(g.state.log.at(-1)!.text).toBe('Настройки игры: «Проигранный бой губит партию» — выключено.')
    expect(g.state.rules).toEqual({ guardsBar: false, defeatKills: false })
    g.setRule('guardsBar', true)
    expect(g.state.rules).toEqual({ guardsBar: true, defeatKills: false })
    // что делают сами правила — tests/guards.test.ts, «настройки игры: оба правила стол может выключить»
  })
})

describe('команда setRule', () => {
  it('меняет настройку, пишет в журнал и действует в идущем бою', () => {
    const g = new GameSession(blankGame(), null)
    g.quickStart()
    g.startEncounter([{ monsterId: 'ork', count: 1 }])
    // настроек никто не трогал — у боя их нет, действует положение по умолчанию
    expect(g.combat!.rules).toBeUndefined()
    g.setRule('topRollHits', false)
    expect(g.state.rules).toEqual({ topRollHits: false })
    expect(g.combat!.rules).toEqual({ topRollHits: false })
    expect(g.state.log.at(-1)!.text).toBe('Настройки игры: «18 на кубике попадает всегда» — выключено.')
    g.abortCombat()
    // новый бой начинается по настройкам стола
    g.startEncounter([{ monsterId: 'ork', count: 1 }])
    expect(g.combat!.rules).toEqual({ topRollHits: false })
    g.setRule('topRollHits', true)
    expect(g.combat!.rules).toEqual({ topRollHits: true })
    expect(g.state.log.at(-1)!.text).toContain('включено')
  })

  it('в бою сессии герой с защитой 19 получает удар на 18 — и не получает, когда настройка выключена', () => {
    const round = (on: boolean) => {
      const g = new GameSession(blankGame(), null)
      const w = g.addHero('Конан', 'warrior')
      w.defenseBonus = 19 - heroDefense(w, idx)
      if (!on) g.setRule('topRollHits', false)
      g.startEncounter([{ monsterId: 'ork', count: 1 }])
      g.combat!.turn = 'monsters'
      top()
      g.monstersAct()
      return w.lives < w.maxLives
    }
    expect(round(true)).toBe(true)
    expect(round(false)).toBe(false)
  })

  it('новая партия играет по тем же настройкам; загруженное сохранение — по своим', () => {
    const g = new GameSession(blankGame(), null)
    g.setRule('topRollHits', false)
    g.quickStart()
    expect(g.state.rules).toEqual({ topRollHits: false })
    g.newGame()
    expect(g.state.rules).toEqual({ topRollHits: false })
    expect(parseSave(JSON.stringify(g.state)).rules).toEqual({ topRollHits: false })
  })

  it('настройки, которой нет, не принимает; менять настройки в комнате вправе хозяин', () => {
    const g = new GameSession(blankGame(), null)
    expect(() => g.setRule('__proto__' as never, true)).toThrow(/Нет такой настройки/)
    expect(() => g.setRule('nope' as never, true)).toThrow(/Нет такой настройки/)
    expect(g.state.rules).toBeUndefined()
    expect(COMMANDS.setRule).toBe('host')
  })
})
