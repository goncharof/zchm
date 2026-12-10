/**
 * Звуки игры — без файлов: короткие сигналы синтезирует Web Audio (стук кубика, удар, промах, заклинание, монеты…).
 * Включает и выключает каждый игрок у себя, настройка хранится в браузере. Браузер даёт звук только после первого
 * нажатия на странице, поэтому журнал, пришедший целиком (загрузка, вход в комнату), не «проигрывается».
 */
import { ref } from 'vue'
import type { LogEntry } from '@/engine/model'

export type Sound = 'dice' | 'hit' | 'miss' | 'spell' | 'coin' | 'death' | 'level' | 'fight' | 'victory' | 'defeat' | 'page'

const KEY = 'zchm.sound'
function readPref(): boolean {
  try { return localStorage.getItem(KEY) !== '0' } catch { return true }
}
export const soundOn = ref(readPref())
export function setSound(on: boolean): void {
  soundOn.value = on
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* нет хранилища */ }
  if (on) play('dice') // слышно, что включилось; заодно — первый звук по нажатию, без него iOS молчит
}

type Ctx = AudioContext
let ctx: Ctx | null = null
let master: GainNode | null = null
let hiss: AudioBuffer | null = null
function audio(): Ctx | null {
  if (ctx) return ctx
  const AC = typeof window === 'undefined' ? undefined : window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  try {
    ctx = new AC()
    master = ctx.createGain()
    master.gain.value = 0.5
    master.connect(ctx.destination)
    // секунда белого шума — из неё режутся стук, шелест и свист
    hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const d = hiss.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  } catch { ctx = null }
  return ctx
}

/** затухающий тон: частота может съезжать (from → to) */
function tone(c: Ctx, at: number, o: { from: number; to?: number; dur: number; gain: number; type?: OscillatorType }): void {
  const osc = c.createOscillator()
  const g = c.createGain()
  osc.type = o.type ?? 'sine'
  osc.frequency.setValueAtTime(o.from, at)
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, at + o.dur)
  g.gain.setValueAtTime(0.0001, at)
  g.gain.exponentialRampToValueAtTime(o.gain, at + 0.008)
  g.gain.exponentialRampToValueAtTime(0.0001, at + o.dur)
  osc.connect(g).connect(master!)
  osc.start(at)
  osc.stop(at + o.dur + 0.02)
}
/** затухающий шум через фильтр: стук (полоса), шелест (верх), глухой удар (низ) */
function noise(c: Ctx, at: number, o: { dur: number; gain: number; filter: BiquadFilterType; from: number; to?: number; q?: number; attack?: number }): void {
  const src = c.createBufferSource()
  src.buffer = hiss
  const f = c.createBiquadFilter()
  f.type = o.filter
  f.Q.value = o.q ?? 1
  f.frequency.setValueAtTime(o.from, at)
  if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, at + o.dur)
  const g = c.createGain()
  g.gain.setValueAtTime(0.0001, at)
  g.gain.exponentialRampToValueAtTime(o.gain, at + (o.attack ?? 0.004))
  g.gain.exponentialRampToValueAtTime(0.0001, at + o.dur)
  src.connect(f).connect(g).connect(master!)
  src.start(at, Math.random() * 0.5, o.dur + 0.02)
}
const notes = (c: Ctx, at: number, freqs: number[], step: number, dur: number, gain: number, type: OscillatorType = 'triangle') =>
  freqs.forEach((f, i) => tone(c, at + i * step, { from: f, dur: i === freqs.length - 1 ? dur * 2 : dur, gain, type }))

const RECIPES: Record<Sound, (c: Ctx, t: number) => void> = {
  // кость катится по столу: частые щелчки, последний — глуше
  dice: (c, t) => {
    for (const [i, d] of [0, 0.055, 0.12, 0.17, 0.25].entries()) noise(c, t + d, { dur: 0.035, gain: 0.5 - i * 0.07, filter: 'bandpass', from: 2400 + ((i * 577) % 1500), q: 3 })
    noise(c, t + 0.33, { dur: 0.06, gain: 0.3, filter: 'bandpass', from: 900, q: 2 })
  },
  hit: (c, t) => { tone(c, t, { from: 150, to: 48, dur: 0.17, gain: 0.7 }); noise(c, t, { dur: 0.09, gain: 0.45, filter: 'lowpass', from: 900 }) },
  miss: (c, t) => noise(c, t, { dur: 0.2, gain: 0.3, filter: 'bandpass', from: 1500, to: 320, q: 1.5, attack: 0.03 }),
  spell: (c, t) => {
    tone(c, t, { from: 520, to: 1040, dur: 0.36, gain: 0.16, type: 'triangle' })
    tone(c, t + 0.06, { from: 780, to: 1560, dur: 0.36, gain: 0.1, type: 'triangle' })
    noise(c, t, { dur: 0.34, gain: 0.05, filter: 'highpass', from: 5200, attack: 0.08 })
  },
  coin: (c, t) => { tone(c, t, { from: 2100, dur: 0.12, gain: 0.16 }); tone(c, t + 0.07, { from: 2800, dur: 0.2, gain: 0.14 }) },
  death: (c, t) => { tone(c, t, { from: 190, to: 55, dur: 0.5, gain: 0.5 }); noise(c, t + 0.05, { dur: 0.32, gain: 0.2, filter: 'lowpass', from: 420 }) },
  level: (c, t) => notes(c, t, [523, 659, 784], 0.11, 0.15, 0.2),
  // сталь из ножен
  fight: (c, t) => { noise(c, t, { dur: 0.28, gain: 0.22, filter: 'bandpass', from: 2600, to: 6400, q: 9, attack: 0.02 }); tone(c, t, { from: 95, dur: 0.12, gain: 0.3 }) },
  victory: (c, t) => notes(c, t, [392, 523, 659, 784], 0.12, 0.16, 0.2),
  defeat: (c, t) => notes(c, t, [392, 311, 262], 0.2, 0.3, 0.2, 'sine'),
  // страница Книги
  page: (c, t) => noise(c, t, { dur: 0.24, gain: 0.09, filter: 'highpass', from: 1700, to: 3200, attack: 0.09 }),
}

let lastAt = 0
/** Сыграть звук. Без Web Audio, при выключенном звуке и чаще раза в 90 мс — молча */
export function play(name: Sound): void {
  if (!soundOn.value) return
  const c = audio()
  if (!c || !master || !hiss) return
  const now = typeof performance === 'undefined' ? Date.now() : performance.now()
  if (now - lastAt < 90) return
  lastAt = now
  try {
    if (c.state === 'suspended') void c.resume()
    RECIPES[name](c, c.currentTime + 0.01)
  } catch { /* звук не обязателен */ }
}

/** Какой звук у записи журнала (null — запись без звука) */
export function soundFor(e: Pick<LogEntry, 'text' | 'kind'>): Sound | null {
  const t = e.text
  if (t.startsWith('Бой начинается')) return 'fight'
  if (/Победа!|Чёрный маг повержен/.test(t)) return 'victory'
  if (/Поражение\.\.\.|Партия погибла/.test(t)) return 'defeat'
  switch (e.kind) {
    case 'death': return 'death'
    case 'hit': case 'damage': return 'hit'
    case 'miss': case 'flee': return 'miss'
    case 'spell': return 'spell'
    case 'luck': return 'dice'
    case 'xp': return /уров/i.test(t) ? 'level' : null
  }
  if (/к\d+ = \d+/.test(t)) return 'dice'
  if (/монет/.test(t) && /получа|наход|бер[её]т|покупа|прода[её]т|плат|отда[её]т/.test(t)) return 'coin'
  return null
}

/** что важнее, если записей пришло несколько сразу (ход монстров): звучит одна */
const PRIORITY: Sound[] = ['victory', 'defeat', 'level', 'death', 'fight', 'spell', 'hit', 'miss', 'dice', 'coin', 'page']
let lastSeen: { t: number; text: string } | null | undefined
/** Озвучить новые записи журнала. Журнал, пришедший целиком (первый показ, загрузка, вход в комнату, новая партия),
 *  не звучит: новыми считаются записи после последней уже виденной */
export function playLog(log: readonly LogEntry[]): Sound | null {
  const prev = lastSeen
  const last = log.at(-1)
  lastSeen = last ? { t: last.t, text: last.text } : null
  if (prev === undefined || !last) return null
  let from = 0
  if (prev) {
    let i = log.length - 1
    while (i >= 0 && !(log[i].t === prev.t && log[i].text === prev.text)) i--
    if (i < 0) return null
    from = i + 1
  }
  const fresh = log.slice(from)
  if (!fresh.length || fresh.length > 30) return null
  const sounds = fresh.map(soundFor).filter((s): s is Sound => !!s)
  const best = PRIORITY.find((s) => sounds.includes(s)) ?? null
  if (best) play(best)
  return best
}
/** для тестов: забыть виденное */
export function resetSoundLog(): void { lastSeen = undefined }
