/**
 * Ответы сценарного ведущего на заклинания, которые движок не отыгрывает («Чувство зла», «Чтение эмоций», «Озарение»,
 * разведка тенью…): вердикт по дереву Книги Жизни и Бестиарию (ХАУСРУЛЫ, docs/RULES.md, п. 17). Сами вердикты — общие с
 * одиночной игрой: src/game/spell-verdicts.ts; здесь к ним добавляются кнопки ведущего.
 */
import { senseVerdict, spellVerdict } from '@/game/spell-verdicts'
import type { Room } from '../rooms'
import type { GmEvent } from './types'
import type { Offer } from './offers'

export function spellReply(room: Room, spell: NonNullable<GmEvent['spell']>): { text: string; offers?: Offer[] } {
  const v = spellVerdict(room, spell)
  return { text: v.text, ...(v.rewind ? { offers: v.rewind.map((x) => ({ label: `⏪ Повторить: ${x.label}`, action: { t: 'rewind' as const, loc: x.loc, n: x.n, id: x.id } })) } : {}) }
}

/** Ответ разведки на названные помещения: «Чувство зла» — враги по Бестиарию, тень — текст входа без наград */
export const senseReply = (room: Room, nums: number[]): string => senseVerdict(room, nums)
