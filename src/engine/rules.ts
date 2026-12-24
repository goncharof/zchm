/** Константы правил, не зависящие от JSON (дублируют src/data/rules.json для типобезопасности). */
export const START_MONEY = 40
export const BASE_DEFENSE = 9
export const UNCONSCIOUS_AT = 0
export const DEAD_AT = -10
export const REST_COST_PER_DAY = 2
export const REST_LIVES_PER_DAY = 5
export const REST_MANA_PER_DAY = 5
export const XP_TRAP_FOUND = 400
// ХАУСРУЛ: порог удачи, которым стену осматривает партия без вора и мага (GameSession.searchRoom)
export const SEARCH_LUCK = 12
export const XP_ARTIFACT_FOUND = 500
export const MAX_LEVEL = 12
/** наибольшее число на к18 */
export const TOP_ROLL = 18

export type RuleId = keyof GameRules
export interface RuleOption {
  id: RuleId
  /** положение, пока стол не выбрал сам (и в старых сохранениях) */
  default: boolean
  title: string
  /** что правило делает и что будет, если его выключить, — строка окна «Настройки игры» */
  text: string
}
/** Настройки игры: правила, которые стол включает и выключает сам (окно «Настройки игры», GameSession.setRule).
 *  Новая настройка — поле в GameRules, строка здесь и проверка `ruleOn` там, где правило действует */
export const RULE_OPTIONS: readonly RuleOption[] = [
  {
    // ХАУСРУЛ (docs/RULES.md, п. 30): в Инструкции такого правила нет — без него герой в полном доспехе неуязвим
    id: 'topRollHits',
    default: true,
    title: '18 на кубике попадает всегда',
    text: 'Выпало 18 на к18 — удар попадает, какой бы ни была защита: и по герою, и по монстру. Выключено — по Инструкции: по герою с защитой 19 и выше монстры обычным ударом не попадают вовсе.',
  },
  {
    // ХАУСРУЛ (docs/RULES.md, п. 26): книга молчит о том, что бывает после бегства, — без правила мимо любого стража убегают
    id: 'guardsBar',
    default: true,
    title: 'Мимо напавших не пройти',
    text: 'Пока не выигран бой с теми, кто напал сам или стоит на пути, вглубь локации не пройти; назад и наружу — можно. Выключено — бегство и поражение дорогу открывают: партия идёт дальше мимо противника.',
  },
  {
    // ХАУСРУЛ (docs/RULES.md, п. 27): Инструкция не говорит, что бывает, когда без сознания все
    id: 'defeatKills',
    default: true,
    title: 'Проигранный бой губит партию',
    text: 'Полегли в бою все герои, и никто не сбежал — помочь им некому, партия гибнет. Выключено — павших никто не добивает: они остаются без сознания, пока их не вылечат или они не отдохнут в трактире.',
  },
]
/** Включено ли правило: выбор стола, а если его нет — положение по умолчанию */
export function ruleOn(rules: GameRules | null | undefined, id: RuleId): boolean {
  return rules?.[id] ?? RULE_OPTIONS.find((o) => o.id === id)?.default ?? false
}

/** Бегство: уровень монстра → число на к18 (стр. 18 Инструкции) */
export function fleeTarget(maxMonsterLevel: number): number {
  if (maxMonsterLevel <= 2) return 10
  if (maxMonsterLevel <= 4) return 11
  if (maxMonsterLevel <= 6) return 12
  if (maxMonsterLevel <= 8) return 13
  if (maxMonsterLevel <= 10) return 14
  return 15
}

import type { ExtraAttackKind } from '@/types'
import type { GameRules } from './model'

export interface ExtraAttackRule {
  kind: ExtraAttackKind
  name: string
  /** бросок удачи, чтобы избежать */
  luck: number
  description: string
}

export const EXTRA_ATTACKS: Record<ExtraAttackKind, ExtraAttackRule> = {
  freeze: {
    kind: 'freeze',
    name: 'Оледенение',
    luck: 12,
    description: 'Персонаж превращается в глыбу льда и теряет 1к18 жизней. 1к6 раундов не может двигаться, жизней при этом не теряет.',
  },
  petrify: {
    kind: 'petrify',
    name: 'Окаменение',
    luck: 13,
    description: 'Персонаж превращается в камень до конца боя. Каждый раунд теряет 1к6 жизней.',
  },
  paralysis: {
    kind: 'paralysis',
    name: 'Паралич',
    luck: 11,
    description: 'Парализованный не может двигаться 1к6 раундов. Каждый раунд теряет 1к3 жизней.',
  },
  poison: {
    kind: 'poison',
    name: 'Яд',
    luck: 10,
    description: 'При попадании отнимается 1к6 жизней, затем по 1 жизни за раунд до противоядия или потери сознания.',
  },
}

export interface BottleRule {
  n: number
  label: string
  effect: 'death' | 'dice' | 'restore-all'
  formula?: string
  luck?: number
  good: boolean
}

/** Бутылки (стр. 16 Инструкции) */
export const BOTTLES: BottleRule[] = [
  { n: 1, label: 'смерть (удача 9)', effect: 'death', luck: 9, good: false },
  { n: 2, label: '−1к6 жизней', effect: 'dice', formula: '-1к6', good: false },
  { n: 3, label: '−1к3 жизней', effect: 'dice', formula: '-1к3', good: false },
  { n: 4, label: '+1к3 жизней', effect: 'dice', formula: '+1к3', good: true },
  { n: 5, label: '+1к6 жизней', effect: 'dice', formula: '+1к6', good: true },
  { n: 6, label: 'восстанавливает все жизни', effect: 'restore-all', good: true },
]
