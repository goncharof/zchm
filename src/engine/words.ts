/** Слова при числах для журнала и подписей: «1 жизнь», «2 жизни», «5 жизней». Без зависимостей — годится и движку. */

/** Форма слова при числе: plural(2, 'день', 'дня', 'дней') → «дня» */
export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n)
  const m10 = a % 10, m100 = a % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

/** «3 жизни» — в именительном и винительном падеже («теряет 3 жизни», «−1 жизнь») */
export const livesWord = (n: number): string => `${n} ${plural(n, 'жизнь', 'жизни', 'жизней')}`
/** «40 очков опыта» */
export const xpWord = (n: number): string => `${n} ${plural(n, 'очко', 'очка', 'очков')} опыта`
/** «10 монет» */
export const coinsWord = (n: number): string => `${n} ${plural(n, 'монета', 'монеты', 'монет')}`
/** «3 раунда» */
export const roundsWord = (n: number): string => `${n} ${plural(n, 'раунд', 'раунда', 'раундов')}`
