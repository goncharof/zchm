/** Лавка глазами покупателя: что герой может носить, что у него уже есть и какую покупку ещё можно вернуть. */
import type { CharacterClass } from '@/types'
import type { DataIndex } from './data'
import type { GameState, Hero, Receipt, ShopKind } from './model'
import { BOW_GROUPS, canUseWeapon, entryByUid, equippedEntry } from './character'
import { handOf } from './inventory'

/** Правило класса одной строкой — словами таблицы классов (стр. 6–8): «оружие — только кинжалы, в одной руке;
 *  метательное — только дротики» */
export function classGearRule(cls: CharacterClass): string {
  const melee = cls.weaponRule === 'любое' ? 'оружие любое' : /оруж/.test(cls.weaponRule) ? cls.weaponRule : `оружие — ${cls.weaponRule}`
  const ranged = cls.rangedRule === 'нет' ? 'метательного нет' : `метательное — ${cls.rangedRule}`
  return `${melee}${cls.oneHandOnly ? ', в одной руке' : ''}; ${ranged}`
}

export interface ShopFit {
  /** герой может этим пользоваться */
  ok: boolean
  /** пользоваться может, но надетое помешает (щит при двуручном оружии в руках) */
  warn?: string
}

/** Годится ли товар герою. Доспехи, щит и шлем книга не ограничивает (docs/RULES.md), класс решает только про оружие;
 *  стрелы нужны тому, кто может взять лук или арбалет. */
export function shopFit(hero: Hero, kind: ShopKind, ref: string, idx: DataIndex): ShopFit {
  if (kind === 'weapon') {
    const cls = idx.cls(hero.classId)
    const w = idx.weapon(ref)
    if (w.group === 'ammo') {
      const g = cls.allowedRangedGroups
      return { ok: g === 'all' || (g !== 'none' && BOW_GROUPS.some((b) => g.includes(b))) }
    }
    return { ok: canUseWeapon(cls, w) }
  }
  if (kind === 'armor' && idx.armor(ref).slot === 'shield') {
    const right = equippedEntry(hero, 'rightHand')
    if (right && handOf(right, idx) === 'two') return { ok: true, warn: 'не с двуручным оружием' }
  }
  return { ok: true }
}

/** Сколько такого товара у героя: надето (в руках) и в мешке */
export function ownedOf(hero: Hero, kind: ShopKind, ref: string): { worn: number; bag: number } {
  const on = new Set(Object.values(hero.equipment))
  let worn = 0, bag = 0
  for (const e of hero.inventory) {
    if (e.kind !== kind || e.ref !== ref) continue
    if (on.has(e.uid)) worn += e.qty
    else bag += e.qty
  }
  return { worn, bag }
}

/** Метка «партия у прилавка»: пока день и место те же, покупку можно вернуть */
export function shopStamp(state: GameState): string {
  return [state.day, state.worldNodeId ?? '', state.locationId ?? '', state.room ?? ''].join('|')
}

/** Последняя покупка героя, которую лавочник ещё примет назад: партия не ушла, боя нет, купленное цело и у героя */
export function lastReceipt(state: GameState, heroUid: string, kind: ShopKind, ref: string): Receipt | undefined {
  const visit = state.shopVisit
  if (!visit || visit.at !== shopStamp(state) || (state.combat && !state.combat.finished)) return undefined
  const hero = state.heroes.find((h) => h.uid === heroUid)
  if (!hero) return undefined
  for (let i = visit.receipts.length - 1; i >= 0; i--) {
    const r = visit.receipts[i]
    if (r.heroUid !== heroUid || r.kind !== kind || r.ref !== ref) continue
    const e = entryByUid(hero, r.entryUid)
    if (e && e.kind === kind && e.ref === ref && e.qty >= r.qty) return r
  }
  return undefined
}
