// Дойти до точки карты: встреча в пути останавливает партию, тест отпускает её и идёт дальше.
import type { GameSession } from '@/game/session'

export function walkTo(s: GameSession, nodeId: string): void {
  for (let i = 0; i < 200 && s.state.worldNodeId !== nodeId; i++) {
    s.travelTo(nodeId)
    for (const n of [...s.state.pendingRoad]) s.dismissRoad(n)
  }
}
