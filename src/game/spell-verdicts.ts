/**
 * Вердикты заклинаний, которые движок не отыгрывает («Чувство зла», «Чтение эмоций», «Чтение силы», «Обаяние»,
 * «Озарение», «Невидимая стена», разведка тенью и вселением души) и обхода под «Невидимостью» и «Отворотом мертвецов»:
 * по дереву Книги Жизни и Бестиарию (ХАУСРУЛЫ, docs/RULES.md, п. 17). В сетевой игре их произносит сценарный ведущий
 * (server/gm/spell-replies.ts), в одиночной — пишет в журнал сессия (GameSession.cast).
 */
import { idx } from '@/data'
import type { BookNode } from '@/types'
import type { GameState } from '@/engine/model'
import { allNodes, deadlyEffect, hasResult, nodeText, openNodes, playerText } from './tree'
import { hasWard, isConscious } from '@/engine/character'
import { UNDEAD } from '@/engine/combat'
import { REL_SEE, isYard, lookAround } from '@/engine/plans'
import { foeName, foesAt, HUMANS, monsterStats, treeAt } from './scene'

/** Игрокам текст книги показывается без номеров бутылок */
const shown = playerText

/** Где заклинание произнесено: состояние партии и параграф, в котором она стоит */
export interface SpellScene {
  state: GameState
  script: { locationId: string | null; n: number | null; sense?: { kind: 'evil' | 'scout'; left: number } }
  /** одиночная игра: ведущего нет — номера помещений назвать некому, кнопок ведущего нет */
  solo?: boolean
}
export interface SpellCast { id: string; name: string; hero: string }
export interface Verdict {
  text: string
  /** «Возврат времени»: проваленные проверки, которые можно повторить */
  rewind?: { loc: string; n: number; id: string; label: string }[]
}

/** Что разведка узнаёт об одном помещении: «Чувство зла» — враги по Бестиарию, тень — текст входа без наград */
function senseLine(loc: string, num: number, kind: 'evil' | 'scout'): string {
  const tree = treeAt(loc, num)
  if (!tree) return isYard(num) ? 'пусто.' : 'такого помещения нет на плане.'
  if (kind === 'evil') {
    const foes = allNodes(tree).flatMap((x) => (x.hints?.monsters ?? []).filter((m) => !idx.monsterById.get(m)?.special).map((id) => ({ id, count: x.hints?.monsterCounts?.[id] ?? 1 })))
    const merged = new Map<string, number>()
    for (const f of foes) merged.set(f.id, Math.max(merged.get(f.id) ?? 0, f.count))
    return merged.size ? `зло — ${[...merged].map(([id, count]) => foeName({ id, count })).join(', ')}.` : 'зла не чувствуется.'
  }
  const entry = openNodes(tree, `${loc}:${num}`, []).map((x) => nodeText(x)).filter(Boolean).join(' ')
  return shown(entry) || 'ничего не видно'
}

/** Разведка по плану локации: соседние помещения называются стороной и видом выхода («впереди дверь»), а не номером —
 *  номеров непройденных помещений партия не знает. Сначала те, где партия ещё не была. null — плана нет (или партия не в
 *  локации): номера называет игрок */
function senseAround(scene: SpellScene, kind: 'evil' | 'scout', left: number): string | null {
  const s = scene.state
  const loc = s.locationId
  const plan = loc && !s.gmMode && scene.script.locationId === loc ? idx.planById.get(loc) : undefined
  if (!plan || !loc) return null
  const views = lookAround(plan, s.room, s.heading, s.visited[loc] ?? [], s.secrets)
  const order = [...views.filter((v) => !v.known), ...views.filter((v) => v.known)].slice(0, left)
  if (!order.length) return '• Выходов отсюда не видно — прощупывать нечего.'
  return order.map((v) => { const where = `${REL_SEE[v.rel]} ${v.what}`; return `• ${where[0].toUpperCase()}${where.slice(1)}: ${senseLine(loc, v.to, kind)}` }).join('\n')
}

/** Вердикт заклинания, которое движок не отыгрывает: по дереву Книги Жизни и Бестиарию (ХАУСРУЛЫ, docs/RULES.md,
 *  п. 17). Вне параграфа заклинанию не на что опереться */
export function spellVerdict(scene: SpellScene, spell: SpellCast): Verdict {
  const c = scene.state.combat
  const inFight = !!c && !c.finished
  const foes = inFight ? c!.monsters.filter((m) => !m.dead && !m.fled) : []
  const loc = scene.script.locationId
  const n = scene.script.n
  const here = loc && n != null ? foesAt(loc, n, scene.state.claimed ?? []) : null
  const nowhere = `«${spell.name}»: партия не в помещении — заклинанию не на что опереться. ${scene.solo ? 'Примените его в помещении локации или при встрече в пути.' : 'Назовите номер помещения и примените его там.'}`
  const t = (lines: (string | false | undefined)[]) => lines.filter(Boolean).join('\n')
  const heroes = scene.state.heroes.filter((h) => !h.status.dead && isConscious(h))
  switch (spell.id) {
    case 'priest-chtenie-sily': {
      if (foes.length) {
        const lines = foes.map((m) => {
          const attacks = Array.isArray(m.attacks) ? `атаки ${m.attacks.join('-')}` : m.attacks === 'death' ? 'смертельная атака' : m.attacks === 'magic' ? 'бьёт только магией' : 'не атакует'
          const magic = m.spells?.length ? `магия: ${m.spells.join(', ')} (маны ${m.mana ?? 0})` : 'магией не владеет'
          return `• ${m.name}: уровень ${m.level}, защита ${m.defense + m.defenseMod}, жизни ${m.lives}/${m.maxLives}, ${attacks}, храбрость ${m.courage ?? 'нет'}; ${magic}.`
        })
        return { text: t([`${spell.hero} читает силу противников:`, ...lines]) }
      }
      if (!here) return { text: nowhere }
      if (!here.visible.length) return { text: `${spell.hero} читает силу: рядом нет никого, кого стоило бы опасаться.${here.hidden ? ' Но что-то здесь всё же скрыто.' : ''}` }
      return { text: t([`${spell.hero} читает силу тех, кто здесь:`, ...here.visible.map((f) => monsterStats(f.id, f.count))]) }
    }
    case 'priest-chtenie-emotsiy': {
      if (foes.length) return { text: `${spell.hero} читает эмоции: ${foes.map((m) => m.name).join(', ')} — волны ненависти и злобы, они будут драться.` }
      if (!here) return { text: nowhere }
      const lines = [`${spell.hero} читает эмоции:`]
      for (const f of here.visible) lines.push(`• ${foeName(f)}: злоба и ненависть — нападёт.`)
      for (const id of here.npcs) lines.push(`• ${idx.monsterById.get(id)?.name ?? id}: спокоен, зла не держит.`)
      if (here.hidden) lines.push('• Поблизости чувствуется затаённая угроза: кто-то ждёт своего часа.')
      if (lines.length === 1) lines.push('вокруг никого с сильными чувствами.')
      return { text: t(lines) }
    }
    case 'priest-chuvstvo-zla': {
      if (!loc) return { text: nowhere }
      const around = senseAround(scene, 'evil', 3)
      if (around !== null) return { text: `${spell.hero} прислушивается к злу вокруг. ХАУСРУЛ: заклинание прощупывает до трёх соседних помещений.\n${around}` }
      if (scene.solo) return { text: `${spell.hero} прислушивается к злу вокруг: что в соседних помещениях, решите по книге.` }
      scene.script = { ...scene.script, sense: { kind: 'evil', left: 3 } }
      return { text: `${spell.hero} прислушивается к злу вокруг. ХАУСРУЛ: заклинание прощупывает до трёх соседних помещений — назовите их номера одной репликой, например «зло 7, 12».` }
    }
    case 'mage-ozhivlenie-teni':
    case 'mage-vselenie-dushi': {
      if (!loc) return { text: nowhere }
      const left = spell.id === 'mage-vselenie-dushi' ? 3 : 1
      const how = spell.id === 'mage-vselenie-dushi' ? 'вселяется в мёртвое тело и отправляется на разведку' : 'оживляет свою тень и посылает её вперёд'
      const around = senseAround(scene, 'scout', left)
      if (around !== null) return { text: `${spell.hero} ${how}. ХАУСРУЛ: разведка показывает, что видно при входе в ${left === 1 ? 'соседнее помещение' : 'соседние помещения (до трёх)'}, без наград и отметок.\n${around}` }
      if (scene.solo) return { text: `${spell.hero} ${how}: что видно в соседних помещениях, решите по книге.` }
      scene.script = { ...scene.script, sense: { kind: 'scout', left } }
      return { text: `${spell.hero} ${spell.id === 'mage-vselenie-dushi' ? 'вселяется в мёртвое тело и отправляется на разведку' : 'оживляет свою тень и посылает её вперёд'}. ХАУСРУЛ: разведка показывает, что видно при входе в ${left === 1 ? 'одно соседнее помещение' : 'помещения (до трёх)'}, без наград и отметок — назовите ${left === 1 ? 'номер' : 'номера'} репликой «разведка 7».` }
    }
    case 'priest-ozarenie': {
      if (!here || !loc || n == null) return { text: nowhere }
      const tree = treeAt(loc, n)!
      const P = `${loc}:${n}`
      const open = openNodes(tree, P, scene.state.claimed ?? [])
      const lines = [`Боги отвечают ${spell.hero}:`]
      for (const x of open) {
        for (const piece of x.text.filter((p) => p.gm)) lines.push(`• ${shown(piece.t)}`)
        if (x.teaser) lines.push(`• ${x.teaser}`)
      }
      // смертельно опасные пути среди ещё не выбранных вариантов
      const deadly = (x: BookNode): boolean => (x.effects ?? []).some(deadlyEffect) || (x.then ?? []).some((c) => c.on !== 'choice' && deadly(c))
      for (const x of open) for (const ch of (x.then ?? []).filter((c) => c.on === 'choice' && !open.includes(c))) if (deadly(ch)) lines.push(`• Остерегайтесь: «${shown(ch.label ?? '')}» — этот путь может стоить жизни.`)
      if (lines.length === 1) lines.push('здесь нет скрытых тайн и опасностей, о которых стоило бы предупредить.')
      return { text: t(lines) }
    }
    case 'priest-obayanie': {
      if (inFight) return { text: `«${spell.name}» в бою бессильно: противники уже взялись за оружие.` }
      if (!here) return { text: nowhere }
      const people = here.visible.filter((f) => HUMANS.has(f.id))
      const others = here.visible.filter((f) => !HUMANS.has(f.id))
      if (!here.visible.length) return { text: `${spell.hero} неотразим, но убеждать здесь некого.` }
      if (!people.length) return { text: `«${spell.name}» действует только на людей, а здесь ${here.visible.map(foeName).join(', ')}.` }
      return { text: t([`${spell.hero} убеждает ${people.map(foeName).join(', ')}: они пропускают вас без боя — бой можно не начинать (ХАУСРУЛ). Добыча, которую они стерегут, остаётся при них.`, others.length ? `На ${others.map(foeName).join(', ')} обаяние не действует.` : undefined]) }
    }
    case 'mage-nevidimaya-stena': {
      if (inFight) return { text: `${spell.hero} ставит невидимую стену: сквозь неё не пройдут ни ${foes.map((m) => m.name).join(', ')}, ни герои. ХАУСРУЛ: партия может отступить без погони — нажмите «Бежать» каждым героем или закончите бой отступлением.` }
      if (!here || !here.visible.length) return { text: `${spell.hero} ставит невидимую стену, но отгораживаться здесь не от кого.` }
      return { text: `${spell.hero} ставит невидимую стену между партией и ${here.visible.map(foeName).join(', ')}: они не доберутся до вас, и вы можете уйти без боя (ХАУСРУЛ). Всё, что за ними, остаётся за стеной.` }
    }
    case 'mage-nevidimost':
    case 'priest-otvorot-mertvetsov': {
      if (inFight) return { text: `«${spell.name}» наложено — движок учтёт его в этом бою.` }
      if (!here || !here.visible.length) return { text: `«${spell.name}» действует до ближайшего боя — там движок учтёт его сам.` }
      const undead = spell.id === 'priest-otvorot-mertvetsov'
      const covered = heroes.filter((h) => hasWard(h, undead ? 'undead' : 'invisible'))
      const uncovered = heroes.filter((h) => !covered.includes(h))
      const living = here.visible.filter((f) => !UNDEAD.has(f.id))
      if (undead && living.length) return { text: `«${spell.name}» отводит глаза только мертвецам, а здесь ${living.map(foeName).join(', ')} — живые, они вас заметят.` }
      if (uncovered.length) return { text: `${covered.map((h) => h.name).join(', ') || 'Никто'} ${covered.length === 1 ? 'может' : 'могут'} пройти мимо ${here.visible.map(foeName).join(', ')} незамеченным${covered.length === 1 ? '' : 'и'}, но ${uncovered.map((h) => h.name).join(', ')} — нет: заметят всю партию. Защита держится до ближайшего боя.` }
      return { text: `Под «${spell.name}» вся партия: ${here.visible.map(foeName).join(', ')} вас не заметят — бой можно не начинать, идите дальше (ХАУСРУЛ). Добыча за ними остаётся им.` }
    }
    case 'priest-vozvrat-vremeni':
    case 'mage-vozvrat-vremeni': {
      if (inFight) return { text: `«${spell.name}» в бою: цель перебрасывает кубики своего последнего действия — сценарный ведущий этого не считает, договоритесь за столом.` }
      if (!here || !loc || n == null) return { text: nowhere }
      const P = `${loc}:${n}`
      const tree = treeAt(loc, n)!
      // проваленные проверки удачи этого помещения можно отыграть назад: отметка провала снимается, кнопка возвращается
      const failed = allNodes(tree).filter((x) => hasResult(P, x.id, scene.state.claimed ?? [], 'fail') && (x.hints?.luck?.length || x.hints?.game))
      if (!failed.length) return { text: `${spell.hero} возвращает время, но отыгрывать назад здесь нечего: проваленных проверок нет.` }
      return { text: `${spell.hero} возвращает время на один шаг: проваленную проверку можно повторить (ХАУСРУЛ).`, rewind: failed.map((x) => ({ loc, n, id: x.id, label: shown(x.label ?? (x.hints?.game ? 'игра в кости' : `удача ${x.hints?.luck?.join(', ')}`)) })) }
    }
    default:
      return { text: `«${spell.name}»: сценарный ведущий такие заклинания не отыгрывает — исход решите сами по описанию заклинания (ИИ-ведущий, когда он доступен, разыграет его по тексту книги).` }
  }
}

/** Ответ разведки на названные помещения: «Чувство зла» — враги по Бестиарию, тень — текст входа без наград */
export function senseVerdict(scene: SpellScene, nums: number[]): string {
  const sense = scene.script.sense!
  const loc = scene.script.locationId
  if (!loc) { delete scene.script.sense; return 'Партия вышла из локации — разведка не удалась.' }
  const lines: string[] = []
  for (const num of nums.slice(0, sense.left)) lines.push(`• ${num}: ${senseLine(loc, num, sense.kind)}`)
  sense.left -= Math.min(nums.length, sense.left)
  if (sense.left <= 0) delete scene.script.sense
  return lines.join('\n')
}
