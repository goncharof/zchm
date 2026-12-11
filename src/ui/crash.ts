import { ref, type App } from 'vue'
import type { GameState } from '@/engine/model'

/**
 * Сбой игры — ошибка, которую код не ждал. Игра выложена в сеть: сбой на чужом телефоне разработчик не увидит, пока игрок
 * о нём не расскажет, — поэтому игроку показывается окно «Что-то сломалось» с отчётом, который можно скопировать и
 * прислать. Никуда сам отчёт не отправляется. Ожидаемые отказы игры (GameError: не хватает монет, не тот ход) сбоем не
 * считаются: если обработчик экрана их не поймал, игрок видит обычное уведомление.
 */
export interface Crash {
  message: string
  stack: string
  /** где поймана ошибка: интерфейс, страница, фоновая задача */
  where: string
  at: number
  /** не загрузилась часть игры (пропала сеть или вышла новая версия): лечится обновлением страницы */
  chunk: boolean
}

/** Первый сбой с загрузки страницы: его показывает окно (src/components/CrashDialog.vue) */
export const crash = ref<Crash | null>(null)
/** Сколько сбоев было с загрузки страницы: следующие за первым — обычно его следствие, окно на них не открывается */
export const crashCount = ref(0)

/** Шум браузера, а не ошибка игры: цикл ResizeObserver и ошибка чужого скрипта без подробностей */
const IGNORE = /ResizeObserver loop|^Script error\.?$/
const CHUNK = /dynamically imported module|Importing a module script failed|Unable to preload CSS|Loading chunk/i

function asError(err: unknown): Error {
  if (err instanceof Error) return err
  if (typeof err === 'string') return new Error(err)
  try { return new Error(JSON.stringify(err) ?? String(err)) } catch { return new Error(String(err)) }
}

export function reportCrash(err: unknown, where: string): void {
  const e = asError(err)
  if (IGNORE.test(e.message)) return
  crashCount.value++
  if (crash.value) return
  const name = e.name && e.name !== 'Error' ? `${e.name}: ` : ''
  crash.value = {
    message: `${name}${e.message || 'неизвестная ошибка'}`.slice(0, 400),
    stack: (e.stack ?? '').split('\n').slice(0, 14).join('\n'),
    where,
    at: Date.now(),
    chunk: CHUNK.test(e.message),
  }
}

/** Ловить ошибки интерфейса, страницы и фоновых задач. onRefusal — отказ игры (GameError), который не поймал экран */
export function installCrashHandlers(app: App, onRefusal: (message: string) => void): void {
  const handle = (err: unknown, where: string) => {
    if (err instanceof Error && err.name === 'GameError') { onRefusal(err.message); return }
    console.error(err)
    reportCrash(err, where)
  }
  app.config.errorHandler = (err, _vm, info) => handle(err, `интерфейс (${info})`)
  window.addEventListener('error', (e) => handle(e.error ?? e.message, 'страница'))
  window.addEventListener('unhandledrejection', (e) => handle(e.reason, 'фоновая задача'))
}

export interface CrashContext {
  build: string
  route: string
  agent: string
  online: boolean
  game: GameState | null
}

/** Отчёт для разработчика: что сломалось и где была партия. Имён героев, текста чата и кода комнаты в нём нет */
export function crashReport(c: Crash, ctx: CrashContext): string {
  const g = ctx.game
  const party = g ? g.heroes.map((h) => `${h.classId} ${h.level} ур.${h.status.dead ? ' (погиб)' : h.status.unconscious ? ' (без сознания)' : ''}`).join(', ') : ''
  const fight = g?.combat ? `бой: раунд ${g.combat.round}, ${g.combat.phase}, ход ${g.combat.turn}, противники ${[...new Set(g.combat.monsters.map((m) => m.monsterId))].join(', ')}` : ''
  return [
    '«Заклятье Чёрного мага» — отчёт о сбое',
    `Сборка: ${ctx.build}; время: ${new Date(c.at).toISOString()}`,
    `Экран: ${ctx.route}; игра: ${ctx.online ? 'по сети' : 'одиночная'}${g?.gmMode ? ', режим ведущего' : ''}`,
    g ? `Партия: день ${g.day}; место: ${g.locationId ? `${g.locationId}, помещение ${g.room ?? 'вход'}` : `карта, ${g.worldNodeId ?? '—'}`}; герои: ${party || 'нет'}` : 'Партия не начата',
    fight,
    `Где поймано: ${c.where}; сбоев с загрузки страницы: ${crashCount.value}`,
    `Ошибка: ${c.message}`,
    c.stack,
    `Браузер: ${ctx.agent}`,
  ].filter(Boolean).join('\n')
}
