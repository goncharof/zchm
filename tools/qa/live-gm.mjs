// Визуальный прогон живого ведущего: хозяин ведёт партию с пульта «Книга ведущего» на экране «Стол», игрок видит только
// рассказ и план, открытый по мере пути. Нужны pnpm dev --port 5177 и pnpm server (8787).
//   node tools/qa/live-gm.mjs [url] [outDir]
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
const BASE = process.argv[2] ?? 'http://localhost:5177/'
const OUT = process.argv[3] ?? 'tools/qa/out'
mkdirSync(OUT, { recursive: true })
const problems = []
const browser = await chromium.launch({ channel: 'chrome', headless: true })
async function player(label, viewport, touch = false) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => problems.push(`[${label}] pageerror: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`[${label}] console: ${m.text()}`) })
  await page.goto(BASE)
  await page.evaluate(() => localStorage.clear())
  await page.goto(BASE)
  const shot = async (name) => { await page.waitForTimeout(300); await page.screenshot({ path: `${OUT}/live-gm-${label}-${name}.png`, fullPage: true }) }
  const scrolls = async (name) => { if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) problems.push(`[${label}] горизонтальная прокрутка: ${name}`) }
  return { page, shot, scrolls }
}
const host = await player('host', { width: 1280, height: 860 })
const guest = await player('guest', { width: 390, height: 844 }, true)

// хозяин создаёт комнату с живым ведущим и собирает партию
await host.page.getByPlaceholder('Например, Иван').fill('Иван')
await host.page.locator('select').filter({ hasText: 'ИИ-ведущий' }).selectOption('human')
await host.page.getByRole('button', { name: 'Создать комнату' }).click()
await host.page.waitForURL(/#\/table/)
const code = (await host.page.locator('.room-chip').first().textContent()).trim().slice(0, 6)
await guest.page.getByPlaceholder('Например, Иван').fill('Пётр')
await guest.page.getByPlaceholder('Код комнаты').fill(code)
await guest.page.getByRole('button', { name: 'Войти', exact: true }).click()
await guest.page.waitForURL(/#\/table/)
await host.page.goto(BASE + '#/')
await host.page.getByRole('button', { name: 'Быстрый старт' }).click()
await host.page.waitForURL(/#\/map/)

// на карте книга закрыта: ведущий вводит партию в локацию с пульта
await host.page.goto(BASE + '#/table')
const book = host.page.locator('.gm-book')
await book.waitFor()
if (!(await book.innerText()).includes('Партия на карте')) problems.push('[host] у партии на карте книга ведущего не говорит, где партия')
await host.shot('01-on-map')
await book.getByRole('button', { name: /^Войти/ }).click()
await host.page.waitForFunction(() => document.querySelector('.gm-book')?.textContent.includes('партия у входа'))
await host.shot('02-at-gate')

// ведущий ведёт партию воротами: открывается параграф с этапами
await book.locator('.gm-ways button').first().click()
await host.page.waitForFunction(() => /§ 40/.test(document.querySelector('.gm-book .gm-where')?.textContent ?? ''))
if (!(await book.locator('.paragraph-text').count())) problems.push('[host] в книге ведущего нет текста параграфа')
if ((await book.locator('.gm-ways button').count()) < 3) problems.push('[host] у помещения 40 меньше трёх выходов')
await host.shot('03-room')
await host.scrolls('стол ведущего')

// «Прочитать игрокам»: текст сцены уходит в чат репликой ведущего
await book.getByRole('button', { name: 'Прочитать игрокам' }).first().click()
await guest.page.waitForFunction(() => document.querySelectorAll('.gm-msg').length > 0, null, { timeout: 5000 }).catch(() => problems.push('[guest] реплика ведущего не дошла'))
await guest.shot('04-table')
await guest.scrolls('стол игрока')
const scene = (await book.locator('.paragraph-text').first().innerText()).trim().slice(0, 40)
if (!(await guest.page.locator('.gm-chat-log').innerText()).includes(scene.slice(0, 25))) problems.push('[guest] в чате нет прочитанного текста сцены')

// игрок видит план, открытый до помещения, куда его привёл ведущий; текста книги у него нет
await guest.page.goto(BASE + '#/location/zolotoy-gorod')
await guest.page.waitForTimeout(700)
await guest.shot('05-location')
if (await guest.page.locator('.paragraph-text').count()) problems.push('[guest] игрок видит текст книги на экране локации')

// ещё одно помещение и тайные пометки: ведущий идёт дальше, пока не встретит этап с пометкой «Тайное»
for (let i = 0; i < 6 && !(await book.locator('.gm-secret').count()); i++) {
  const next = book.locator('.gm-ways button:not(.ghost)').first()
  // по книге монстры напали сами — идёт бой, выходы закрыты
  if (!(await next.count()) || !(await next.isEnabled())) break
  await next.click()
  await host.page.waitForTimeout(350)
}
await host.shot('06-further')
// телефон ведущего: тот же стол в одну колонку
await host.page.setViewportSize({ width: 390, height: 844 })
await host.page.waitForTimeout(300)
await host.shot('07-phone')
await host.scrolls('стол ведущего на телефоне')
await browser.close()
console.log(problems.length ? problems.join('\n') : `Проблем не найдено (комната ${code})`)
