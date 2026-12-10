// Звуки игры (src/ui/sound.ts): какая запись журнала как звучит и что считается новой записью.
import { beforeEach, describe, expect, it } from 'vitest'
import type { LogEntry } from '@/engine/model'
import { play, playLog, resetSoundLog, soundFor } from '@/ui/sound'

const e = (text: string, kind: LogEntry['kind'] = 'info', t = 1): LogEntry => ({ t, text, kind })
beforeEach(resetSoundLog)

describe('звук записи журнала', () => {
  it('по виду записи и по тексту', () => {
    expect(soundFor(e('Бой начинается: Гнолл. Первый раунд — дистанция: метательное оружие и заклинания.'))).toBe('fight')
    expect(soundFor(e('Конан атакует Гнолл: к18 = 15 ≥ 11 — Гнолл теряет 3 жизни.', 'damage'))).toBe('hit')
    expect(soundFor(e('Конан промахивается.', 'miss'))).toBe('miss')
    expect(soundFor(e('Гнолл повержен!', 'death'))).toBe('death')
    expect(soundFor(e('Мерлин произносит «Магическая стрела».', 'spell'))).toBe('spell')
    expect(soundFor(e('Конан бросает удачу 12: к18 = 7 — неудача.', 'luck'))).toBe('dice')
    expect(soundFor(e('Победа! Опыт за бой: 90.', 'xp'))).toBe('victory')
    expect(soundFor(e('Поражение... Опыт за бой: 0.', 'xp'))).toBe('defeat')
    expect(soundFor(e('Команда отступила. Опыт за бой: 10.', 'xp'))).toBeNull()
    expect(soundFor(e('Конан достигает 1 уровня.', 'xp'))).toBe('level')
    expect(soundFor(e('Конан получает 50 очков опыта.', 'xp'))).toBeNull()
    expect(soundFor(e('Бросок к6 = 4.'))).toBe('dice')
    expect(soundFor(e('Конан покупает меч за 10 монет.'))).toBe('coin')
    expect(soundFor(e('Партия входит: Золотой город.'))).toBeNull()
  })
})

describe('новые записи журнала', () => {
  it('первый показ журнала и журнал, пришедший целиком, не звучат', () => {
    expect(playLog([e('Бой начинается: Гнолл.', 'info', 1)])).toBeNull()
    // другой журнал: прежней последней записи в нём нет
    expect(playLog([e('Новая партия.', 'info', 5), e('Гнолл повержен!', 'death', 6)])).toBeNull()
  })

  it('звучит одна запись — важнейшая из новых; повтор того же журнала молчит', () => {
    const log = [e('Партия входит: Золотой город.', 'info', 1)]
    expect(playLog(log)).toBeNull()
    log.push(e('Гнолл промахивается.', 'miss', 2), e('Конан атакует Гнолл: к18 = 15.', 'damage', 3), e('Гнолл повержен!', 'death', 4))
    expect(playLog(log)).toBe('death')
    expect(playLog(log)).toBeNull()
    // сетевая игра: состояние приходит новым объектом — новые записи находятся по последней виденной
    const next = [...log.map((x) => ({ ...x })), e('Победа! Опыт за бой: 90.', 'xp', 5)]
    expect(playLog(next)).toBe('victory')
    // пустой журнал новой партии — снова «первый показ»
    expect(playLog([])).toBeNull()
    expect(playLog([e('Новая партия.', 'info', 9)])).toBe(null)
  })

  it('без Web Audio звук молчит и не падает', () => {
    expect(() => play('dice')).not.toThrow()
  })
})
