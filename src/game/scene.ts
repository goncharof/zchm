/**
 * Что есть в параграфе Книги Жизни, где стоит партия: его дерево этапов, противники — видимые и затаившиеся, — персонажи.
 * Общие для сценарного ведущего (server/gm) и одиночной игры: по ним отвечают заклинания без механики
 * (src/game/spell-verdicts.ts) и вопросы игроков.
 */
import { idx } from '@/data'
import type { BookNode } from '@/types'
import { allNodes, canFightHints, hasResult, openNodes, paragraphTree } from './tree'

export function treeAt(loc: string, n: number): BookNode | undefined {
  const p = idx.locationById.get(loc)?.paragraphs.find((x) => x.n === n)
  return p ? paragraphTree(p) : undefined
}

/** Люди по Бестиарию — на них действует «Обаяние» («трактирщиков, стражников, но не торговцев») */
export const HUMANS = new Set(['chelovek', 'strazhnik', 'rytsar', 'razboynik', 'berserker', 'amazonka', 'druid', 'belyy-mag', 'chernyy-zhrets'])

/** Противники параграфа, с которыми бой ещё не выигран: по открытым этапам (видимые) и по скрытым (засады за выбором) */
export function foesAt(loc: string, n: number, claimed: readonly string[]): { visible: { id: string; count: number; node: BookNode }[]; hidden: boolean; npcs: string[] } {
  const tree = treeAt(loc, n)
  if (!tree) return { visible: [], hidden: false, npcs: [] }
  const P = `${loc}:${n}`
  const open = openNodes(tree, P, claimed)
  const ids = new Set(open.map((x) => x.id))
  const visible = open.flatMap((node) => (hasResult(P, node.id, claimed, 'won') ? [] : (node.hints?.monsters ?? []).filter((m) => !idx.monsterById.get(m)?.special).map((id) => ({ id, count: node.hints?.monsterCounts?.[id] ?? 1, node }))))
  const hidden = allNodes(tree).some((node) => !ids.has(node.id) && canFightHints(node.hints))
  const npcs = open.flatMap((node) => [...(node.hints?.monsters ?? []).filter((m) => idx.monsterById.get(m)?.special), ...(node.npcs ?? [])])
  return { visible, hidden, npcs: [...new Set(npcs)] }
}

export const foeName = (f: { id: string; count: number }) => `${idx.monster(f.id).name}${f.count > 1 ? ` ×${f.count}` : ''}`

/** Характеристики монстра по Бестиарию («Чтение силы» вне боя) */
export function monsterStats(id: string, count: number): string {
  const m = idx.monster(id)
  const attacks = Array.isArray(m.attacks) ? `атаки ${m.attacks.join('-')}` : m.attacks === 'death' ? 'смертельная атака' : m.attacks === 'magic' ? 'бьёт только магией' : 'не атакует'
  const magic = m.spells?.length ? `магия: ${m.spells.join(', ')} (маны ${m.mana ?? 0})` : 'магией не владеет'
  return `• ${m.name}${count > 1 ? ` ×${count}` : ''}: уровень ${m.level ?? '—'}, защита ${m.defense ?? '—'}, жизни ${m.lives ?? '—'}, ${attacks}, храбрость ${m.courage ?? 'нет'}; ${magic}.`
}
