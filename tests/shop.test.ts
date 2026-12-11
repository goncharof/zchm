// Лавка глазами покупателя: что герой может носить, купленное надевается само, ошибочную покупку можно вернуть.
import { describe, expect, it } from 'vitest'
import { idx } from '@/data'
import { checkEnd } from '@/engine/combat'
import { addToInventory, equip } from '@/engine/inventory'
import { heroDefense } from '@/engine/character'
import { classGearRule, lastReceipt, ownedOf, shopFit } from '@/engine/shop'
import { seededRng, setRng } from '@/engine/dice'
import { COMMANDS, GameSession, blankGame } from '@/game/session'

function shop() {
  setRng(seededRng(5))
  const s = new GameSession(blankGame(), null)
  const w = s.addHero('Конан', 'warrior')
  const m = s.addHero('Мерлин', 'mage')
  const p = s.addHero('Брат Тук', 'priest')
  const t = s.addHero('Бильбо', 'thief')
  for (const h of [w, m, p, t]) h.money = 1000
  return { s, w, m, p, t }
}
const worn = (h: { equipment: Record<string, string | undefined>; inventory: { uid: string; ref: string }[] }, slot: string) =>
  h.inventory.find((e) => e.uid === h.equipment[slot])?.ref

describe('лавка: что герой может носить', () => {
  it('правило класса — словами таблицы классов', () => {
    expect(classGearRule(idx.cls('mage'))).toBe('оружие — только кинжалы, в одной руке; метательное — только дротики')
    expect(classGearRule(idx.cls('priest'))).toBe('оружие — только палицы, в одной руке; метательного нет')
    expect(classGearRule(idx.cls('warrior'))).toBe('оружие любое; метательное — любое')
    expect(classGearRule(idx.cls('thief'))).toMatch(/^кроме двуручного оружия; /)
  })

  it('оружие — по классу, стрелы — тем, кто берёт лук или арбалет, доспехи — всем', () => {
    const { w, m, p, t } = shop()
    expect(shopFit(m, 'weapon', 'kinzhal', idx).ok).toBe(true)
    expect(shopFit(m, 'weapon', 'mech-korotkiy', idx).ok).toBe(false)
    expect(shopFit(m, 'weapon', 'drotik', idx).ok).toBe(true)
    expect(shopFit(m, 'weapon', 'strela', idx).ok).toBe(false)
    expect(shopFit(p, 'weapon', 'drotik', idx).ok).toBe(false)
    expect(shopFit(p, 'weapon', 'strela', idx).ok).toBe(false)
    // жрец держит оружие в одной руке: двуручная палица не для него
    expect(shopFit(p, 'weapon', 'palitsa', idx).ok).toBe(true)
    expect(shopFit(p, 'weapon', 'zolotaya-palitsa', idx).ok).toBe(false)
    expect(shopFit(t, 'weapon', 'mech-dvuruchnyy', idx).ok).toBe(false)
    expect(shopFit(t, 'weapon', 'strela', idx).ok).toBe(true)
    for (const h of [w, m, p, t]) for (const a of ['laty', 'schit', 'shlem', 'latnye-rukavitsy']) expect(shopFit(h, 'armor', a, idx).ok).toBe(true)
  })

  it('щит помечен, когда в руках двуручное оружие', () => {
    const { w } = shop()
    expect(shopFit(w, 'armor', 'schit', idx).warn).toBeUndefined()
    equip(w, addToInventory(w, 'weapon', 'mech-dvuruchnyy').uid, idx)
    expect(shopFit(w, 'armor', 'schit', idx)).toEqual({ ok: true, warn: 'не с двуручным оружием' })
  })
})

describe('лавка: купленное надевается само, если место свободно', () => {
  it('доспех, щит и оружие в пустые места; второе такое же — в мешок', () => {
    const { s, w } = shop()
    s.buyItem(w.uid, 'armor', 'kozhanyy-dospeh')
    s.buyItem(w.uid, 'armor', 'schit')
    s.buyItem(w.uid, 'weapon', 'mech-korotkiy')
    expect([worn(w, 'body'), worn(w, 'shield'), worn(w, 'rightHand')]).toEqual(['kozhanyy-dospeh', 'schit', 'mech-korotkiy'])
    expect(heroDefense(w, idx)).toBe(11)
    expect(s.state.log.at(-1)!.text).toBe('Конан покупает и берёт в руку: меч короткий.')
    // второй меч и второй такой же доспех руку и тело не занимают
    s.buyItem(w.uid, 'weapon', 'mech-korotkiy')
    s.buyItem(w.uid, 'armor', 'kozhanyy-dospeh')
    expect(w.equipment.leftHand).toBeUndefined()
    expect(ownedOf(w, 'weapon', 'mech-korotkiy')).toEqual({ worn: 1, bag: 1 })
    expect(ownedOf(w, 'armor', 'kozhanyy-dospeh')).toEqual({ worn: 1, bag: 1 })
    expect(s.state.log.at(-1)!.text).toBe('Конан покупает: кожаный доспех.')
  })

  it('доспех лучше надетого сменяет его, хуже — остаётся в мешке', () => {
    const { s, w } = shop()
    s.buyItem(w.uid, 'armor', 'zheleznaya-kolchuga')
    s.buyItem(w.uid, 'armor', 'kozhanyy-dospeh')
    expect(worn(w, 'body')).toBe('zheleznaya-kolchuga')
    s.buyItem(w.uid, 'armor', 'laty')
    expect(worn(w, 'body')).toBe('laty')
    expect(ownedOf(w, 'armor', 'zheleznaya-kolchuga')).toEqual({ worn: 0, bag: 1 })
  })

  it('чужое для класса оружие и стрелы в руки не берутся; двуручное не сбрасывает щит', () => {
    const { s, w, m } = shop()
    s.buyItem(m.uid, 'weapon', 'mech-korotkiy')
    expect(m.equipment).toEqual({})
    s.buyItem(m.uid, 'weapon', 'drotik', 10)
    s.buyItem(m.uid, 'weapon', 'drotik', 10)
    expect(worn(m, 'ranged')).toBe('drotik')
    expect(ownedOf(m, 'weapon', 'drotik')).toEqual({ worn: 20, bag: 0 })
    s.buyItem(w.uid, 'weapon', 'strela', 10)
    s.buyItem(w.uid, 'armor', 'schit')
    s.buyItem(w.uid, 'weapon', 'mech-dvuruchnyy')
    expect(w.equipment).toEqual({ shield: w.equipment.shield })
    expect(worn(w, 'shield')).toBe('schit')
  })
})

describe('лавка: возврат покупки', () => {
  it('возвращается последняя покупка за полную цену; снятый ради неё доспех надевается обратно', () => {
    const { s, w } = shop()
    s.buyItem(w.uid, 'armor', 'kozhanyy-dospeh')
    s.buyItem(w.uid, 'armor', 'laty')
    expect(w.money).toBe(1000 - 10 - 300)
    s.refundItem(w.uid, 'armor', 'laty')
    expect(w.money).toBe(990)
    expect(worn(w, 'body')).toBe('kozhanyy-dospeh')
    expect(ownedOf(w, 'armor', 'laty')).toEqual({ worn: 0, bag: 0 })
    // чек один — второй раз те же деньги не получить
    expect(() => s.refundItem(w.uid, 'armor', 'laty')).toThrow(/куплено здесь/)
    expect(w.money).toBe(990)
  })

  it('из двух одинаковых доспехов назад идёт второй — тот, что в мешке', () => {
    const { s, w } = shop()
    s.buyItem(w.uid, 'armor', 'kozhanyy-dospeh')
    s.buyItem(w.uid, 'armor', 'kozhanyy-dospeh')
    s.refundItem(w.uid, 'armor', 'kozhanyy-dospeh')
    expect(ownedOf(w, 'armor', 'kozhanyy-dospeh')).toEqual({ worn: 1, bag: 0 })
    expect(w.money).toBe(990)
  })

  it('стрелы возвращаются той же пачкой, что куплены; найденные и чужие — нет', () => {
    const { s, w, t } = shop()
    addToInventory(w, 'weapon', 'strela', 4)
    expect(lastReceipt(s.state, w.uid, 'weapon', 'strela')).toBeUndefined()
    expect(() => s.refundItem(w.uid, 'weapon', 'strela')).toThrow(/куплено здесь/)
    s.buyItem(w.uid, 'weapon', 'strela', 10)
    s.buyItem(w.uid, 'weapon', 'strela')
    s.refundItem(w.uid, 'weapon', 'strela')
    s.refundItem(w.uid, 'weapon', 'strela')
    expect(ownedOf(w, 'weapon', 'strela')).toEqual({ worn: 0, bag: 4 })
    expect(w.money).toBe(1000)
    // купил один герой — другой за него не вернёт; переданная вещь назад тоже не идёт
    const before = t.money
    s.buyItem(w.uid, 'weapon', 'kinzhal')
    expect(() => s.refundItem(t.uid, 'weapon', 'kinzhal')).toThrow(/куплено здесь/)
    s.transferItem(w.uid, t.uid, w.inventory.find((e) => e.ref === 'kinzhal')!.uid)
    expect(() => s.refundItem(w.uid, 'weapon', 'kinzhal')).toThrow(/куплено здесь/)
    expect(() => s.refundItem(t.uid, 'weapon', 'kinzhal')).toThrow(/куплено здесь/)
    expect(t.money).toBe(before)
  })

  it('проданное не вернуть: ни второй раз, ни вместо найденного', () => {
    const { s, w } = shop()
    s.buyItem(w.uid, 'weapon', 'mech-dlinnyy')
    s.sellItem(w.uid, w.inventory.find((e) => e.ref === 'mech-dlinnyy')!.uid)
    addToInventory(w, 'weapon', 'mech-dlinnyy')
    expect(() => s.refundItem(w.uid, 'weapon', 'mech-dlinnyy')).toThrow(/куплено здесь/)
    expect(w.money).toBe(1000 - 100 + 50)
  })

  it('партия ушла из лавки — покупка окончательна: другой день, другое место, бой', () => {
    const day = shop()
    day.s.buyItem(day.w.uid, 'armor', 'schit')
    day.s.restAll(1)
    expect(() => day.s.refundItem(day.w.uid, 'armor', 'schit')).toThrow(/куплено здесь/)

    const place = shop()
    place.s.buyItem(place.w.uid, 'armor', 'schit')
    place.s.state.room = 3
    expect(lastReceipt(place.s.state, place.w.uid, 'armor', 'schit')).toBeUndefined()
    // покупка на новом месте открывает новый счёт — старые чеки в него не переходят
    place.s.buyItem(place.w.uid, 'armor', 'shlem')
    place.s.state.room = null
    expect(lastReceipt(place.s.state, place.w.uid, 'armor', 'schit')).toBeUndefined()

    const fight = shop()
    fight.s.buyItem(fight.w.uid, 'weapon', 'mech-korotkiy')
    fight.s.startEncounter([{ monsterId: 'kobold', count: 1 }])
    expect(() => fight.s.refundItem(fight.w.uid, 'weapon', 'mech-korotkiy')).toThrow(/куплено здесь/)
    for (const x of fight.s.state.combat!.monsters) x.dead = true
    checkEnd(fight.s.state.combat!, fight.s.state.heroes)
    fight.s.endCombat()
    expect(() => fight.s.refundItem(fight.w.uid, 'weapon', 'mech-korotkiy')).toThrow(/куплено здесь/)
  })

  it('команда из сети с чужим видом товара ничего не возвращает', () => {
    const { s, w } = shop()
    s.buyItem(w.uid, 'armor', 'schit')
    expect(() => s.refundItem(w.uid, 'artifact' as 'item', 'schit')).toThrow(/куплено здесь/)
    expect(() => s.refundItem(w.uid, 'armor', 'laty')).toThrow(/куплено здесь/)
    expect(w.money).toBe(985)
    expect(ownedOf(w, 'armor', 'schit')).toEqual({ worn: 1, bag: 0 })
  })
})

describe('монеты товарищу', () => {
  it('герой передаёт монеты другому: кошельки у каждого свои, а платить в трактире и лавке надо каждому', () => {
    const { s, w, m } = shop()
    m.money = 0
    s.giveCoins(w.uid, m.uid, 300)
    expect([w.money, m.money]).toEqual([700, 300])
    expect(s.state.log.at(-1)!.text).toBe('Конан передаёт 300 монет — Мерлин.')
    expect(COMMANDS.giveCoins).toBe('owner')
  })

  it('больше, чем есть, не передать; дробное, отрицательное и нулевое число отклоняются', () => {
    const { s, w, m } = shop()
    expect(() => s.giveCoins(w.uid, m.uid, 1001)).toThrow(/не хватает монет/)
    for (const bad of [0, -5, 2.5, Number.NaN, '10x' as unknown as number]) expect(() => s.giveCoins(w.uid, m.uid, bad)).toThrow(/Неверное количество/)
    expect([w.money, m.money]).toEqual([1000, 1000])
  })

  it('кошелёк погибшего забирают, а погибшему монет не дают; самому себе — ничего не происходит', () => {
    const { s, w, m } = shop()
    m.status.dead = true
    expect(() => s.giveCoins(w.uid, m.uid, 10)).toThrow(/погиб/)
    s.giveCoins(m.uid, w.uid, 1000)
    expect([w.money, m.money]).toEqual([2000, 0])
    s.giveCoins(w.uid, w.uid, 500)
    expect(w.money).toBe(2000)
  })
})
