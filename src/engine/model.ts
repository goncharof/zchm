/**
 * Модель состояния партии. Всё сериализуемо в JSON (сохранения в localStorage / файл).
 */
import type { ClassId, ExtraAttackKind, PlanSide, WardKind } from '@/types'
import type { LootItem } from './loot'

export type InventoryKind = 'weapon' | 'armor' | 'item' | 'artifact' | 'bottle' | 'scroll' | 'trophy'

export interface InventoryEntry {
  /** уникальный id экземпляра */
  uid: string
  kind: InventoryKind
  /** id из weapons/armor/items; для артефакта — номер 1..18 строкой; для свитка — id заклинания; для бутылки — номер 1..6;
   *  для трофея — id из TROPHIES (src/engine/loot.ts) */
  ref: string
  qty: number
  /** бутылка/свиток опознаны */
  identified?: boolean
  /** оружие смазано ядом (действует на первое попадание) */
  poisoned?: boolean
  /** ответ распознавателя напитков: только «опасна или нет», и он может ошибиться (стр. 21) */
  verdict?: 'safe' | 'danger'
}

export type ShopKind = 'weapon' | 'armor' | 'item'

/** Покупка, которую ещё можно вернуть лавочнику (ХАУСРУЛ: за полную цену, пока партия не ушла из лавки) */
export interface Receipt {
  heroUid: string
  kind: ShopKind
  ref: string
  qty: number
  /** заплачено за всё */
  paid: number
  /** запись инвентаря, в которую легла покупка */
  entryUid: string
  /** доспех, который герой снял ради купленного: при возврате надевается обратно */
  replaced?: string
}

/** Украшения-артефакты (15–18) — у каждого свой слот: носятся все четыре сразу, бонусы суммируются (ХАУСРУЛ, docs/RULES.md п. 6) */
export type EquipSlot = 'rightHand' | 'leftHand' | 'ranged' | 'body' | 'shield' | 'helmet' | 'gloves' | 'bracelet' | 'ring' | 'amulet' | 'necklace'

export interface HeroStatus {
  /** раундов паралича/оледенения осталось */
  paralysis?: number
  freeze?: number
  petrified?: boolean
  /** раундов отравления оружием осталось; -1 = яд монстра (до противоядия) */
  poison?: number
  unconscious?: boolean
  dead?: boolean
  /** заклинание «Инициатива»: в ближайшем бою герои атакуют первыми */
  initiative?: boolean
  /** раундов удушья (заклинание монстра): −1к3 жизней за раунд */
  choke?: number
  /** статусы, наложенные в этот ход монстров: первый отсчёт пропускается, чтобы герой пропустил полные N раундов */
  fresh?: ('paralysis' | 'freeze')[]
  /** «Несчастье» монстра: до конца боя кубики бросаются дважды, берётся меньшее */
  cursed?: boolean
  /** «Очаровывание» монстра: uid заклинателя; герой не действует, пока чары не спадут */
  charmed?: string
}

export interface Hero {
  uid: string
  name: string
  classId: ClassId
  level: number
  xp: number
  strength: number
  dexterity: number
  accuracy: number
  luck: number
  /** прибавки к защите от уровней ("з+1") */
  defenseBonus: number
  lives: number
  maxLives: number
  mana: number
  maxMana: number
  money: number
  inventory: InventoryEntry[]
  equipment: Partial<Record<EquipSlot, string>>
  spellbook: string[]
  /** сколько заклинаний можно выбрать после перехода на уровень (ХАУСРУЛ) */
  pendingSpellPicks: number
  status: HeroStatus
  /** временные эффекты заклинаний на текущий бой */
  buffs: Buff[]
}

export interface Buff {
  source: string
  stat: 'strength' | 'dexterity' | 'accuracy' | 'luck' | 'defense' | 'attacks' | 'ward' | 'weapon'
  amount: number
  /** amount — множитель (x2), а не прибавка */
  multiplier?: boolean
  /** раундов осталось; -1 = до конца боя */
  rounds: number
  /** для stat = 'ward' */
  ward?: WardKind
  /** заряд (Воздушный щит: суммарные уровни заклинаний) */
  charge?: number
  /** общий запас заряда у нескольких героев (Воздушный щит на всю партию) */
  poolId?: string
  /** для stat = 'weapon': временное магическое оружие; table — таблица атак по к6 вместо формулы («Воплощение») */
  weapon?: { name: string; attacks: string; table?: number[]; dexterityBonus?: number; attacksPerRound?: number; lifesteal?: boolean }
}

/** Спутник (неигровой персонаж, стр. 16 Инструкции): сражается за партию оговорённое число боёв */
export interface Companion {
  uid: string
  monsterId: string
  name: string
  lives: number
  maxLives: number
  battlesLeft: number
  /** попутчик-вор: в первую же ночь (отдых или день пути) уходит, украв столько монет — GameSession.nightfall */
  steals?: number
}

/** Призванное существо или иллюзия на стороне героев */
export interface AllyInstance {
  uid: string
  ownerUid: string
  /** союзник — спутник партии (после боя его жизни и счётчик боёв сохраняются) */
  companionUid?: string
  /** может выйти из-под контроля (1 на к6 каждый ход): зомби или очарованный монстр */
  unstable?: 'zombie' | 'charm'
  /** из какого монстра бестиария (для выхода из-под контроля) */
  monsterId?: string
  name: string
  defense: number
  /** формула урона ("1к18", "2к6+2") или 'none' для иллюзий */
  attacks: string
  lives: number
  maxLives: number
  /** раундов осталось; -1 = до конца боя */
  rounds: number
  decoy?: boolean
  dead?: boolean
  attackMultiplier: number
  /** удача жертвы против атаки («Огненная ящерица»: выкинула 12 — только 1к6) */
  saveLuck?: number
  saveAttacks?: string
}

export interface MonsterInstance {
  uid: string
  /** головы одного многоголового чудовища (Гидра) */
  groupId?: string
  monsterId: string
  name: string
  level: number
  lives: number
  maxLives: number
  defense: number
  attacks: number[] | 'death' | 'magic' | 'none'
  courage: number | null
  points: number
  extraAttacks?: { kind: ExtraAttackKind; threshold: number }[]
  mana?: number
  spells?: string[]
  /** проверка храбрости уже делалась */
  courageChecked: boolean
  fled: boolean
  dead: boolean
  /** тело уже поднято «Оживлением мертвеца» */
  raised?: boolean
  /** защиты от заклинаний героев: Огненный щит поглощает, Отражение магии возвращает заклинание (rounds −1 — до конца боя) */
  wards?: { kind: 'antimagic' | 'reflect' | 'crystal'; level: number; rounds: number; source: string }[]
  /** бонус к броску попадания (Ловкость, Огненный меч) */
  hitMod?: number
  /** Молитва: прибавка к следующему броску попадания */
  prayer?: number
  /** заклинания-усиления, уже наложенные монстром в этом бою (не повторяет) */
  buffed?: string[]
  /** призван заклинанием монстра: трофеев не оставляет */
  summoned?: boolean
  /** ослабления героев, уже наложенные на монстра (id заклинаний): повторно не складываются */
  debuffs?: string[]
  /** «Землетрясение»: раундов, в которые ещё отнимается 1к18 */
  quake?: number
  /** раундов паралича/сна/оледенения */
  disabled?: number
  disabledKind?: 'sleep' | 'paralysis' | 'freeze' | 'charm'
  petrified?: boolean
  /** временные модификаторы от заклинаний */
  defenseMod: number
  attackMod: number
  attackMultiplier: number
  /** раундов отравления оружием (по 1к6 за раунд) */
  poison?: number
  /** удержан «Рукой»: защита −2, атаки вдвое до конца боя */
  held?: boolean
  /** раундов удушья: −1к3 за раунд */
  choke?: number
  /** не может выкинуть удачу от заклинаний */
  noSave?: boolean
  /** атаки −2 от устрашения и т.п. учитываются в attackMod */
  sleeping?: boolean
  /** «Несчастье»: бросает кубики дважды и берёт меньшее */
  cursed?: boolean
  /** кто наложил урон со временем — ему идёт опыт за отнятые жизни */
  dotBy?: Partial<Record<'poison' | 'choke' | 'petrify' | 'paralysis' | 'quake', string>>
}

export interface LogEntry {
  t: number
  text: string
  kind?: 'hit' | 'miss' | 'damage' | 'spell' | 'info' | 'xp' | 'death' | 'flee' | 'luck'
}

/** Настройки игры — правила, которые стол включает и выключает сам (RULE_OPTIONS в src/engine/rules.ts, окно
 *  «Настройки игры», docs/RULES.md, п. 30). Поля нет — правило в положении по умолчанию (`ruleOn`) */
export interface GameRules {
  /** ХАУСРУЛ: 18 на к18 — попадание при любой защите; false — по Инструкции (бросок ниже защиты не попадает никогда) */
  topRollHits?: boolean
  /** ХАУСРУЛ (docs/RULES.md, п. 26): мимо тех, кто напал или стоит на пути, вглубь не пройти, пока бой не выигран;
   *  false — бегство и поражение дорогу открывают */
  guardsBar?: boolean
  /** ХАУСРУЛ (docs/RULES.md, п. 27): полегли все и никто не сбежал — партия гибнет; false — павшие остаются без
   *  сознания */
  defeatKills?: boolean
}

export interface CombatState {
  round: number
  /** настройки игры на этот бой — копия state.rules: её кладёт сессия (startEncounter, setRule), движок читает отсюда */
  rules?: GameRules
  /** повышения уровня в ход монстров (опыт за урон со временем, отражённое заклинание) — объявляет сессия */
  levelUps?: import('./character').LevelUp[]
  /** первый раунд — дистанция (метательное оружие и заклинания), затем ближний бой */
  phase: 'ranged' | 'melee'
  turn: 'heroes' | 'monsters'
  monsters: MonsterInstance[]
  /** призванные существа и иллюзии */
  allies: AllyInstance[]
  /** uid героев, уже сходивших в этом раунде */
  acted: string[]
  /** дополнительные действия героев в этом раунде (воин 12 ур., «Замедление времени») */
  extraActions: Record<string, number>
  /** uid героев, сбежавших с поля боя */
  escaped: string[]
  /** что можно подобрать после победы: heroUid → id оружия → количество (дротики, копья, попавшие стрелы) */
  recover: Record<string, Record<string, number>>
  /** трофеи с убитых врагов — появляются при победе, герои забирают их до завершения боя */
  loot?: LootItem[]
  initiative?: { heroes: number; monsters: number }
  /** откуда начался бой — чтобы вернуться */
  returnTo?: string
  /** этап Книги Жизни «локация:номер:этап», где начат бой: итог отмечается в state.claimed (src/game/tree.ts) */
  bookPlace?: string
  finished?: 'victory' | 'fled' | 'defeat'
  /** опыт, начисленный за бой (для сводки) */
  xpEarned: Record<string, number>
  /** жизни, мана и уровень героев в начале боя — для итога боя («♥ 20 → 14», новый уровень); в старых сохранениях нет */
  before?: Record<string, { lives: number; mana: number; level: number }>
}

export interface GameState {
  version: number
  createdAt: number
  updatedAt: number
  heroes: Hero[]
  /** текущий узел карты мира */
  worldNodeId: string | null
  /** узлы карты мира, где партия уже была (ХАУСРУЛ: карта открывается постепенно — src/engine/world.ts, knownNodes) */
  seenNodes?: string[]
  /** текущая локация Книги Жизни (если партия внутри) */
  locationId: string | null
  /** помещение локации, где стоит партия (null — у входа); ХАУСРУЛ: по локации идут из помещения в соседнее (src/engine/plans.ts) */
  room?: number | null
  /** куда партия смотрит на плане — сторона, в которую она шла последний раз: от неё считаются «впереди», «направо», «налево» */
  heading?: PlanSide | null
  /** посещённые параграфы: locationId -> номера */
  visited: Record<string, number[]>
  /** найденные потайные двери: ключи `secretKey` («локация:меньший-больший», src/engine/plans.ts) */
  secrets?: string[]
  /** помещения («локация:номер»), где стену осмотрели и ничего не нашли: повторить можно, войдя в локацию заново */
  searched?: string[]
  /** локации, которых больше нет (затоплены, рухнули — последствие книги `leave` с `ruin`): войти в них нельзя */
  ruined?: string[]
  /** монстры, идущие по следам партии (последствие книги `stalker`): присоединяются к врагам в первом же бою */
  stalkers?: { monsterId: string; count: number }[]
  /** игровой день */
  day: number
  gmMode: boolean
  /** разрешить в команде героев одного класса (ХАУСРУЛ владельца: по умолчанию классы не повторяются) */
  allowDuplicateClasses?: boolean
  /** настройки игры: правила, которые стол выбрал сам (GameSession.setRule); новая партия их сохраняет */
  rules?: GameRules
  combat: CombatState | null
  log: LogEntry[]
  /** найденные артефакты (номера), чтобы не выпадали повторно */
  artifactsFound: number[]
  /** встреча в пути, которая случилась и ещё не разыграна (номер параграфа главы «Дорога»); партия стоит на клетке, где
   *  она выпала. Список — на случай старых сохранений, где встречи бросались на весь путь сразу */
  pendingRoad: number[]
  /** куда партия шла, когда её остановила встреча (узел карты): путь можно продолжить */
  journey?: string
  /** выбранный стартовый узел карты */
  startNodeId: string
  /** спутники партии */
  companions: Companion[]
  /** партия победила Чёрного мага */
  victory?: { day: number; heroUid: string; heroName: string }
  /** «Призрачный дракон» вызван для перелёта: следующий переход — втрое быстрее (uid мага) */
  flight?: string
  /** из какого фонтана и в какой день пили: снова — только на следующий день (иначе бесконечное лечение в дуэли) */
  fountainUsed?: { place: string; day: number }
  /** награды из текста книги, уже взятые без ведущего (ключи «локация:§:часть:награда») — второй раз не выдаются */
  claimed?: string[]
  /** покупки у прилавка: `at` — день и место (src/engine/shop.ts, shopStamp); с уходом партии вернуть их уже нельзя */
  shopVisit?: { at: string; receipts: Receipt[] }
  seed?: number
}

export const SAVE_VERSION = 1

let counter = 0
export function uid(prefix = 'id'): string {
  counter = (counter + 1) % 1_000_000
  return `${prefix}_${Date.now().toString(36)}_${counter.toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`
}
