/** События игры для ведущего, которые строятся не только из команд игроков: путь по карте начинает и сам ведущий. */
import type { GameState } from '@/engine/model'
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

/** Бой закрыт (GameSession.endCombat уже выполнен): исход и трофеи — по журналу этого боя. Событие одно и для кнопки
 *  «Завершить бой», и для слов «завершаем бой» у сценарного ведущего */
export function combatEndEvent(s: GameState): GmEvent {
  const log = [...s.log].reverse()
  const last = log.find((e) => /Победа!|Команда отступила|Поражение/.test(e.text))
  const start = log.findIndex((e) => e.text.startsWith('Бой начинается'))
  const loot = log.slice(0, start < 0 ? 30 : start).filter((e) => /забирает трофей|подбирает:/.test(e.text)).reverse()
  const outcome = last?.text.startsWith('Победа!') ? 'victory' : last?.text.startsWith('Команда отступила') ? 'fled' : 'defeat'
  return { type: 'combatEnd', outcome, text: [`Бой окончен. ${last?.text ?? ''}`.trim(), ...loot.map((e) => e.text)].join(' ') }
}
