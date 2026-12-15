/**
 * Общие типы данных игры «Заклятье Чёрного мага».
 * JSON-файлы в src/data/ должны соответствовать этим интерфейсам.
 */

export type ClassId = 'warrior' | 'barbarian' | 'thief' | 'mage' | 'priest'
export type Caster = 'priest' | 'mage'
/** л = любая рука, п = правая рука, д = двуручное */
export type Hand = 'any' | 'right' | 'two'
export type ExtraAttackKind = 'petrify' | 'freeze' | 'paralysis' | 'poison'
export type StatKey = 'strength' | 'dexterity' | 'accuracy' | 'luck' | 'defense'

/** Строка таблицы уровней класса */
export interface LevelRow {
  level: number
  xp: number
  lives: number
  mana?: number
  /** прибавка характеристики при достижении уровня, напр. { strength: 1 } */
  bonus?: Partial<Record<StatKey, number>>
  /** особое свойство 12-го уровня */
  special?: string
}

export interface CharacterClass {
  id: ClassId
  name: string
  caster?: Caster
  description: string
  /** правила по оружию словами, как в инструкции */
  weaponRule: string
  rangedRule: string
  /** допустимые группы оружия; 'all' = любое */
  allowedWeaponGroups: string[] | 'all'
  forbiddenHands?: Hand[]
  allowedRangedGroups: string[] | 'all' | 'none'
  oneHandOnly?: boolean
  levels: LevelRow[]
}

export interface Weapon {
  id: string
  name: string
  group: 'sword' | 'axe' | 'mace' | 'dagger' | 'other' | 'bow' | 'crossbow' | 'dart' | 'ammo' | 'unarmed'
  price: number
  /** шесть чисел: урон по результату к6 */
  attacks?: number[]
  hand?: Hand
  ranged?: boolean
  throwable?: boolean
  accuracyBonus?: number
  note?: string
  /** вещь Книги Жизни, а не лавки (меч тролля, клюка, коробочка, шишки): не покупается и не продаётся */
  book?: boolean
  /** годится любому классу */
  anyClass?: boolean
  /** попадает без броска: «понюхай из этой коробочки — напавший монстр теряет 7 жизней» */
  alwaysHits?: boolean
  /** урон ровно по таблице: сила, усиления и яд не прибавляются */
  fixed?: boolean
  /** расходуется: брошенное не подбирают, у оружия ближнего боя каждое попадание тратит одну штуку (меч тролля
   *  ломается при первом попадании, клюка действует три раза) */
  spent?: boolean
  /** что случается с израсходованной вещью: «ломается», «теряет силу» */
  spentText?: string
  /** при попадании владелец сам теряет столько жизней (клюка) */
  selfDamage?: number
  /** сколько штук (применений) в одной находке: число или формула кубиков («2к18» — от 2 до 36 шишек) */
  uses?: number | string
}

export interface Armor {
  id: string
  name: string
  price: number
  slot: 'body' | 'shield' | 'helmet' | 'gloves'
  /** абсолютное значение защиты (для доспехов на тело) */
  defense?: number
  /** прибавка к защите (щит, шлем) */
  defenseBonus?: number
  strengthBonus?: number
}

export interface Item {
  id: string
  name: string
  price: number
  description: string
}

export interface Artifact {
  /** номер 1..18 по броску к18 */
  n: number
  id: string
  name: string
  kind: 'melee' | 'ranged' | 'armor' | 'accessory'
  attacks?: number[]
  hand?: Hand
  defense?: number
  defenseBonus?: number
  strengthBonus?: number
  luckBonus?: number
  accuracyBonus?: number
  /** особое свойство словами (стрела раздваивается, всегда попадает...) */
  special?: string
  description: string
}

export type ControlKind =
  | 'sleep'        // спит N раундов, беззащитен
  | 'paralysis'    // 1к6 раундов, −1к3 жизней за раунд
  | 'petrify'      // до конца боя, −1к6 за раунд
  | 'freeze'       // −1к18 жизней и 1к6 раундов без действий
  | 'web'          // теряет половину жизней
  | 'fear'         // слабые бегут, у сильных атаки −2
  | 'hold'         // удержан: защита −2, атаки вдвое
  | 'choke'        // защита −4, атаки вдвое, −1к3 за раунд
  | 'charm'        // переходит на сторону героев
  | 'slay'         // гибнет, если уровень не выше maxLevel
  | 'slay-undead'  // мертвец обращается в прах
  | 'nosave'       // не может выкинуть удачу от заклинаний
  | 'return'       // сбежавший монстр возвращается в бой
  | 'curse'        // «Несчастье»: монстр бросает кубики дважды и берёт меньшее

export type WardKind =
  | 'invulnerable' // атаки не вредят
  | 'invisible'    // монстры не атакуют
  | 'crystal'      // монстры до 2 уровня не могут атаковать
  | 'antimagic'    // Огненный щит: блокирует заклинания монстров, направленные на этого героя
  | 'spell-shield' // Воздушный щит: общий на партию запас 2к6 уровней заклинаний, отражает особые атаки
  | 'air-wall'     // защита от метательного оружия
  | 'undead'       // мертвецы не замечают
  | 'luck'         // следующий бросок удачи успешен
  | 'infinite-mana'// мана не убывает
  | 'prayer'       // «Молитва»: +3 к следующему броску кубика
  | 'reflect'      // «Отражение магии»: следующее заклинание монстра (уровня не выше мага) бьёт по нему самому

export type SpellEffect =
  | { type: 'damage'; dice: string; perLevel?: boolean; max?: number; targets: 'one' | 'all' | 'many'; slayBelow?: number }
  | { type: 'heal'; perMana: number }
  | { type: 'restore-all' }
  | { type: 'buff'; stat: 'strength' | 'dexterity' | 'accuracy' | 'luck' | 'defense' | 'attacks'; amount: number | string; scope: 'self' | 'ally' | 'party'; duration: string }
  | { type: 'debuff'; stat: 'defense' | 'attacks' | 'strength'; amount: number | string; scope: 'one' | 'all'; duration: string }
  | { type: 'escape' }
  | { type: 'summon'; name: string; defense?: number; attacks?: string; lives?: string; kind?: 'creature' | 'decoy' | 'elemental' | 'demon' | 'copy' | 'zombie' }
  | { type: 'duplicate-bottle' }
  | { type: 'control'; kind: ControlKind; targets: 'one' | 'all'; maxLevel?: number; duration?: string }
  | { type: 'weapon'; name: string; attacks: string; dexterityBonus?: number; attacksPerRound?: number; lifesteal?: boolean; duration: string }
  | { type: 'ward'; kind: WardKind; scope: 'self' | 'ally' | 'party'; duration: string }
  | { type: 'initiative' }
  | { type: 'extra-action' }
  | { type: 'create-bottle' }
  | { type: 'identify' }
  | { type: 'drain-mana'; ratio: number }
  | { type: 'restore-mana'; ratio: number }
  | { type: 'cure' }
  | { type: 'resurrect' }
  | { type: 'empower' }
  /** «Воплощение»: атаки и защита выбранного монстра Бестиария до конца боя, жизни прежние */
  | { type: 'shapeshift' }
  /** «Возврат времени»: герой, который уже сходил в этом раунде, действует заново (перебрасывает кубики) */
  | { type: 'redo' }
  | { type: 'manual' }

export interface Spell {
  id: string
  caster: Caster
  level: number
  name: string
  /** фиксированная стоимость в мане; null, если по формуле */
  cost: number | null
  costFormula?: string
  target?: string
  duration?: string
  /** число, которое противнику нужно выкинуть на к18, чтобы увернуться ("удача от заклинания") */
  luck?: number
  /** фиксированный опыт; null, если по формуле */
  xp: number | null
  xpFormula?: string
  description: string
  effect: SpellEffect
}

export interface Monster {
  id: string
  name: string
  page: number
  level?: number
  /** шесть чисел по к6; 'death' — смертельная атака; 'magic' — бьёт только магией; 'none' — не атакует */
  attacks?: number[] | 'death' | 'magic' | 'none'
  defense?: number
  courage?: number
  mana?: number
  lives?: number
  /** опыт за каждую отнятую жизнь */
  points?: number
  extraAttacks?: { kind: ExtraAttackKind; threshold: number }[]
  /** «Атакует дважды/трижды» — атак за раунд */
  attacksPerRound?: number
  /** «Уничтожение оружия (кроме магического) — N»: при броске к18 ≥ N разъедает оружие в руках */
  destroysWeapon?: number
  spells?: string[]
  luckSave?: { against: string; threshold: number }
  /** NPC без боевых характеристик (Мерлин, Торговец, Чёрный маг...) */
  special?: boolean
  /** многоголовые: число голов и жизни на голову (lives = heads × livesPerHead) */
  heads?: number
  livesPerHead?: number
  /** отрубленные головы отрастают (Гидра): в бою каждая голова — отдельный противник */
  regrows?: boolean
  description: string
  image: string
}

/** Подсказки движку, извлечённые из текста параграфа Книги Жизни */
export interface ParagraphHints {
  /** проверки удачи: число, которое нужно выкинуть */
  luck?: number[]
  /** номера бутылок (1..6), упомянутых в тексте */
  bottles?: number[]
  /** суммы монет, которые можно получить (находки, награды) */
  coins?: number[]
  /** суммы, которые нужно заплатить (цены, поборы, ставки) */
  prices?: number[]
  /** id монстров из бестиария, упомянутых в тексте */
  monsters?: string[]
  /** число монстров по тексту («5 пьяных орков»), если больше одного */
  monsterCounts?: Record<string, number>
  artifact?: boolean
  /** в тексте есть таверна/трактир — можно отдохнуть */
  tavern?: boolean
  /** в тексте есть лавка или торговец */
  shop?: boolean
  /** свитки: уровень и тип заклинания, если указан */
  scrolls?: { caster?: Caster; level?: number }[]
  /** вещи из таблиц правил (ручная разметка дерева): оружие, доспехи, предметы, свитки с названным заклинанием
   *  («свиток с заклинанием “сила” — 3 раза» — три свитка) */
  items?: { kind: 'weapon' | 'armor' | 'item' | 'scroll' | 'trophy'; id: string; qty?: number }[]
  /** монстры этапа нападают сами («набрасывается», «нападает»): бой начинается при открытии этапа, а не кнопкой;
   *  false в ручной разметке отменяет эвристику сборки */
  attack?: boolean
  /** игра в кости с персонажем книги (ХАУСРУЛ: к6 против к6, ничья за соперником). stake и of — ставка в монетах или
   *  жизнях; без ставки или при исходах ok/fail у этапа итог определяют только исходы; times — сколько раз соперник
   *  играет (по умолчанию один раз, если у этапа есть исходы, иначе сколько угодно) */
  game?: { stake?: number; of?: 'coins' | 'lives'; times?: number }
}

export interface RollOption {
  /** результаты кубика, при которых срабатывает вариант */
  values: number[]
  text: string
  hints?: ParagraphHints
}

/** repeat — список бросают много раз («перед каждым черепом», «в каждом из шести домов»); иначе — один бросок */
export type SegmentBlock = { text: string } | { roll: RollOption[]; repeat?: boolean }

/** Часть параграфа: сцена (видна сразу) или ветка решения (исход раскрывается по выбору) */
export interface ParagraphSegment {
  kind: 'scene' | 'branch'
  /** условие ветки: «Если вы его освобождаете» */
  label?: string
  blocks: SegmentBlock[]
  hints?: ParagraphHints
  /** ветка-исход: после победы или поражения в бою, после удачной или проваленной проверки удачи */
  when?: 'win' | 'lose' | 'luckOk' | 'luckFail'
}

/** Когда открывается этап параграфа: enter — вместе с родителем (у корня — при входе), choice — по выбору игроков,
 *  win/lose/flee — по итогу боя родителя, ok/fail — по проверке удачи родителя, roll — по броску его списка,
 *  mark — когда в прохождении есть одна из отметок, в том числе другого помещения («Когда дракон умрет — цепи сами
 *  спадут»: mertvyy-gorod:16:b:won) */
export type NodeOn = 'enter' | 'choice' | 'win' | 'lose' | 'flee' | 'ok' | 'fail' | { roll: number[] } | { mark: string[] }

/** Дословный кусок текста книги; gm — пометка ведущего, игрокам не показывается */
export interface BookText { t: string; gm?: true }

/** Последствие этапа (применяется один раз, GameSession.bookEffects). who: actor — герой, который действует (по
 *  умолчанию), each — каждый живой герой. lives: изменение жизней, death — смерть, half — половина жизней, full — все
 *  жизни, { dice: 6 } — минус 1к6 жизней, { heal: 6 } — плюс 1к6, { set: 1 } — жизней остаётся 1; coins: отрицательное —
 *  потеря, half/third/all — половина, треть или все деньги; strip — пропадают все вещи, кроме артефактов (деньги остаются) */
export type BookEffect =
  | { lives: number | 'death' | 'half' | 'full' | { dice: number } | { heal: number } | { set: number }; who?: 'actor' | 'each' }
  | { strip: true; who?: 'actor' | 'each' }
  | { xp: number; who?: 'actor' | 'each' }
  | { coins: number | 'half' | 'third' | 'all'; who?: 'actor' | 'each' }
  /** спутник на battles боёв; steals — попутчик-вор: в первую же ночь уходит, украв столько монет (игрокам не говорят) */
  | { companion: string; battles?: number; steals?: number }
  /** пропадает оружие: held — то, что в руках (ломается при ударе), best — лучшее, any — какое-нибудь одно (отдают то,
   *  что не жалко); who: party — одно на всю партию. Волшебное оружие (артефакт) не трогают: его нельзя потерять */
  | { weapon: 'held' | 'best' | 'any'; who?: 'actor' | 'each' | 'party' }
  /** пропадают доспехи — все, кроме артефактов */
  | { armor: 'all'; who?: 'actor' | 'each' }
  /** партия оказывается снаружи локации; to — у другой локации (её id), ruin — локации после этого больше нет */
  | { leave: true; to?: string; ruin?: true }
  /** монстр идёт по следам партии и нападает в первом же бою; игрокам об этом не говорят */
  | { stalker: string; count?: number }

/** Этап параграфа (docs/BOOK_STRUCTURE.md, разделы 3 и 7) */
export interface BookNode {
  /** стабильный в параграфе: на него ссылаются отметки прохождения и ключи наград */
  id: string
  on: NodeOn
  /** условие из книги («Если вы его освобождаете») или короткая метка интерфейса («Открыть сундук») */
  label?: string
  text: BookText[]
  /** намёк игрокам, не текст книги: «Похоже, он что-то охраняет» */
  teaser?: string
  /** механика: монстры — бой, luck — проверка удачи, находки, цены, таверна, лавка */
  hints?: ParagraphHints
  /** предмет, который заменяет проверку удачи («магическими отмычками или удача — 12») или сам открывает этап («открыть
   *  можно только магическими отмычками»): с ним этап получает отметку ok */
  passWith?: string
  /** список исходов броска: дети с on.roll; key — место отметки броска (по умолчанию id), repeat — бросают много раз */
  dice?: { sides: number; key?: string; repeat?: true }
  effects?: BookEffect[]
  /** кто здесь, но не враг: торговец, пленник, стражники-союзники (id бестиария или имя) */
  npcs?: string[]
  /** выбрали один вариант — остальные закрываются */
  exclusive?: true
  /** true — противник этого этапа стоит на пути: пока бой с ним не выигран, партия не пройдёт из помещения вглубь, даже
   *  если этап ещё не открыт («прогоняют из замка», «уговаривает не входить»). Этапы, где монстры нападают сами
   *  (hints.attack), преграждают путь и без пометки; false — этот напавший пути не закрывает («бегите наверх»):
   *  src/game/tree.ts, guards */
  bars?: boolean
  /** переход в другое помещение той же локации («летит в центр города (локация 41)») */
  goto?: number
  /** особое действие движка: финальная дуэль с Чёрным магом (GameSession.finalDuelAttack) или фонтан (drinkFountain) */
  action?: 'final-duel' | 'fountain'
  then?: BookNode[]
}

export interface Paragraph {
  n: number
  /** полный текст — только у параграфов без разметки; у размеченных собирается из segments (src/game/book.ts) */
  text?: string
  hints?: ParagraphHints
  /** разбиение на сцену и ветки (tools/segment.py); нет — параграф без выборов */
  segments?: ParagraphSegment[]
  /** дерево этапов, размеченное вручную (tools/book/<локация>.json); остальные получают его из segments на лету */
  tree?: BookNode
}

export interface Location {
  id: string
  name: string
  order: number
  /** путь к плану локации (img/locations/<id>.jpg), если есть */
  plan?: string
  /** страницы Книги Жизни [первая, последняя] */
  pages: [number, number]
  paragraphs: Paragraph[]
}

/** Сторона на плане локации (север — вверх листа) либо лестница вверх или вниз */
export type PlanSide = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW' | 'U' | 'D'

/** Выход из помещения: куда ведёт, в какую сторону по плану и что это — дверь, ворота, лестница; «проход» — открытый путь */
export interface PlanExit {
  to: number
  side: PlanSide
  via: string
  /** скрытый путь (провал, ловушка): партия его не видит и сама им не пойдёт — туда её отправляет текст книги */
  hidden?: true
  /** потайная дверь: не выход, пока партия её не нашла (`GameSession.searchRoom`, `state.secrets`) */
  secret?: true
}

/** Помещение на плане локации: номер параграфа, место на картинке плана (доли ширины и высоты) и что это за место.
 *  Отрицательный номер — место без параграфа (двор между зданиями, перекрёсток): через него идут, но читать там нечего */
export interface PlanRoom {
  n: number
  x: number
  y: number
  /** площадь, улица, переулок, коридор, комната, зал… — так помещение называется в подсказке, пока партия в нём не была */
  kind: string
  exits: PlanExit[]
  /** контур помещения на картинке плана: [x0, y0, x1, y1] в долях ширины и высоты. Есть у помещений с замкнутыми стенами
   *  (tools/plan_boxes.py); у улиц, дворов и пещер его нет — на плане они открываются круглым пятном */
  box?: [number, number, number, number]
}

/** План локации как граф помещений (src/data/plans.json, собирается из tools/plans/<id>.json командой pnpm data:plans) */
export interface LocationPlan {
  id: string
  /** откуда партия попадает в локацию с карты мира: heading — куда она при этом смотрит */
  entrances: { to: number; via: string; heading: PlanSide }[]
  rooms: PlanRoom[]
}

/** Точка на карте мира (координаты в долях ширины/высоты изображения) */
export interface WorldNode {
  id: string
  name: string
  x: number
  y: number
  /** id локации в Книге Жизни, если это замок/город */
  locationId?: string
  /** точка дороги: `cross` — красный крест, клетка пути (на ней можно остановиться); `fork` — развилка без креста:
   *  не клетка и не остановка, партия проходит её, не тратя дня */
  kind?: 'cross' | 'fork'
}

/** Шаг дороги между соседними точками карты: локацией, крестом или развилкой */
export interface WorldEdge {
  from: string
  to: string
}

export interface WorldMap {
  image: string
  width: number
  height: number
  nodes: WorldNode[]
  edges: WorldEdge[]
}
