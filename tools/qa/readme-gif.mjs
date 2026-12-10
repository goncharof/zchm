// Анимация одного хода для README: docs/img/turn.gif — телефон, быстрый старт → ворота → параграф → бой → итог.
// Кадры снимает Chrome, склеивает Pillow из tools/.venv (ffmpeg не нужен).
// Запуск: pnpm dev --port 5177 (в другом терминале), затем `node tools/qa/readme-gif.mjs [url] [outFile]`.
// Кубики в браузере случайные: если бой вышел слишком длинным или коротким, запустить ещё раз.
import { chromium } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const BASE = process.argv[2] ?? 'http://localhost:5177/'
const OUT = process.argv[3] ?? 'docs/img/turn.gif'
const PHONE = { width: 390, height: 760 }
const dir = mkdtempSync(path.join(tmpdir(), 'zchm-gif-'))
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctx = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
const page = await ctx.newPage()
let n = 0
/** кадр: hold — сколько он держится на экране, мс */
const frames = []
async function frame(hold = 1300) {
  await page.waitForTimeout(450)
  const file = path.join(dir, `f${String(n++).padStart(2, '0')}.png`)
  await page.screenshot({ path: file })
  frames.push(`${file}=${hold}`)
}
const top = () => page.evaluate(() => window.scrollTo(0, 0))

await page.goto(BASE)
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('zchm.sound', '0') })
await page.goto(BASE)
await page.waitForSelector('.hero-cover')
await frame(1500)
await page.getByRole('button', { name: 'Быстрый старт' }).click()
await page.waitForURL(/#\/map/)
await page.waitForSelector('.map-node')
await frame(1500)
await page.getByRole('button', { name: /^Войти/ }).click()
await page.waitForSelector('.exits button')
await top()
await frame()
await page.locator('.exits button').first().click()
await page.waitForSelector('.loc-text h2')
await top()
await frame(2200)
// бой из параграфа у ворот (гнолл поджигает дом)
const fight = page.locator('button.danger', { hasText: 'Бой:' }).first()
await fight.scrollIntoViewIfNeeded()
await fight.click()
await page.waitForSelector('text=Раунд')
await top()
await frame(1600)
for (let i = 0; i < 40 && frames.length < 16; i++) {
  if (await page.getByRole('button', { name: 'Завершить бой' }).count()) break
  const monsters = page.getByRole('button', { name: 'Ход монстров' })
  const melee = page.getByRole('button', { name: 'Сойтись вплотную' })
  const attack = page.locator('button.primary.attack').first()
  const skip = page.getByRole('button', { name: 'Пропустить' }).first()
  if (await monsters.count()) await monsters.click()
  else if (await attack.count() && await attack.isEnabled()) await attack.click()
  else if (await melee.count() && !(await attack.count())) await melee.click()
  else if (await skip.count()) await skip.click()
  else break
  await top()
  await frame(1100)
}
// итог боя
await top()
await frame(2600)
await browser.close()

const py = `
import sys
from PIL import Image
out, items = sys.argv[1], sys.argv[2:]
W = 300
imgs, holds = [], []
for it in items:
    f, hold = it.rsplit('=', 1)
    im = Image.open(f).convert('RGB')
    im = im.resize((W, round(im.height * W / im.width)), Image.LANCZOS)
    imgs.append(im)
    holds.append(int(hold))
# одна палитра на все кадры: без мерцания цветов и с меньшим весом
sheet = Image.new('RGB', (W, sum(i.height for i in imgs)))
y = 0
for i in imgs:
    sheet.paste(i, (0, y)); y += i.height
pal = sheet.quantize(colors=96, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
frames = [i.quantize(palette=pal, dither=Image.Dither.NONE) for i in imgs]
frames[0].save(out, save_all=True, append_images=frames[1:], duration=holds, loop=0, optimize=True, disposal=1)
`
execFileSync(path.join(root, 'tools', '.venv', 'bin', 'python'), ['-I', '-c', py, path.resolve(OUT), ...frames], { stdio: 'inherit' })
rmSync(dir, { recursive: true, force: true })
console.log(`Анимация хода для README — ${OUT} (${frames.length} кадров)`)
