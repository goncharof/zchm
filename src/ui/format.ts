import type { EquipSlot } from '@/engine/model'

export const SLOT_NAMES: Record<EquipSlot, string> = {
  rightHand: 'правая рука',
  leftHand: 'левая рука',
  ranged: 'метательное',
  body: 'доспех',
  shield: 'щит',
  helmet: 'шлем',
  gloves: 'рукавицы',
  bracelet: 'браслет',
  ring: 'перстень',
  amulet: 'амулет',
  necklace: 'ожерелье',
}

export const HAND_NAMES: Record<string, string> = { any: 'любая рука', right: 'правая рука', two: 'двуручное' }

export function attacksStr(t?: number[] | string | null): string {
  if (!t) return '—'
  if (Array.isArray(t)) return t.join('-')
  return t === 'death' ? 'смерть' : t === 'magic' ? 'магия' : t === 'none' ? 'нет' : t
}

export function casterName(c: string): string {
  return c === 'mage' ? 'маг' : 'жрец'
}

export function pct(cur: number, max: number): string {
  if (max <= 0) return '0%'
  return `${Math.max(0, Math.min(100, Math.round((cur / max) * 100)))}%`
}

export { plural } from '@/engine/words'

/** Класс в родительном падеже: «не для мага» */
export const CLASS_GENITIVE: Record<string, string> = { warrior: 'воина', barbarian: 'варвара', thief: 'вора', mage: 'мага', priest: 'жреца' }

/** Портрет класса — рисунок Олега Гвалии из Бестиария */
const CLASS_ART: Record<string, string> = {
  warrior: 'img/bestiary/rytsar.jpg',
  barbarian: 'img/bestiary/berserker.jpg',
  thief: 'img/bestiary/razboynik.jpg',
  mage: 'img/bestiary/belyy-mag.jpg',
  priest: 'img/bestiary/druid.jpg',
}
/** Уменьшенная копия рисунка из Бестиария (320 px, tools/build_thumbs.py): плитки, бой, портреты. Статья открывает полный */
export function thumb(image: string): string {
  return image.replace(/^img\/bestiary\//, 'img/bestiary/thumb/')
}
export function classArt(classId: string): string {
  return import.meta.env.BASE_URL + thumb(CLASS_ART[classId] ?? CLASS_ART.warrior)
}

/** Время сохранения: сегодня — «в 21:04», раньше — «18.11 в 21:04» */
export function savedTime(t: number, now = Date.now()): string {
  const d = new Date(t)
  const hm = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  if (new Date(now).toDateString() === d.toDateString()) return `в ${hm}`
  const sameYear = new Date(now).getFullYear() === d.getFullYear()
  const date = d.toLocaleDateString('ru-RU', sameYear ? { day: '2-digit', month: '2-digit' } : { day: '2-digit', month: '2-digit', year: '2-digit' })
  return `${date} в ${hm}`
}
