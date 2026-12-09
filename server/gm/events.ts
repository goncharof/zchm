/** События игры для ведущего, которые строятся не только из команд игроков: путь по карте начинает и сам ведущий. */
import type { Room } from '../rooms'
import type { GmEvent } from './types'

/** Партия прошла по карте: где она теперь, дошла ли до цели, какие встречи из главы «Дорога» выпали в этом переходе */
export function travelEvent(room: Room, before: { worldNodeId: string | null; pendingRoad: readonly number[] }): GmEvent | null {
  const s = room.state
  if (s.worldNodeId === before.worldNodeId) return null
  const node = room.world?.nodes.find((n) => n.id === s.worldNodeId)
  const encounters = s.pendingRoad.slice(before.pendingRoad.length)
  const goal = s.journey ? room.world?.nodes.find((n) => n.id === s.journey)?.name : undefined
  // встреча останавливает партию на клетке, где случилась: после неё путь можно продолжить с карты
  const where = goal ? `Партия в пути (${node?.name ?? s.worldNodeId}), день ${s.day}; шли в «${goal}».` : `Партия прибыла: ${node?.name ?? s.worldNodeId}, день ${s.day}.`
  return { type: 'travel', encounters, text: `${where}${encounters.length ? ` В пути случилась встреча из главы «Дорога»: ${encounters.map((n) => `§ ${n}`).join(', ')}.` : ' В пути ничего не случилось.'}` }
}
