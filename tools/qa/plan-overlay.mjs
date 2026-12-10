// Сверка разметки планов глазами: картинка плана с нарисованными поверх связями помещений (tools/plans/<id>.json).
// Каждая черта должна проходить через значок двери или открытый проход, у каждого значка двери должна быть черта.
//   node tools/qa/plan-overlay.mjs <id> [outDir] [--raw] [--scale 2] [--tiles 2x2] [--box x0,y0,x1,y1]
//   --raw    без связей: чистые увеличенные фрагменты (чтобы прочитать двери, не глядя в разметку)
//   --tiles  на сколько фрагментов резать (столбцы×строки); --box — только этот прямоугольник картинки (пиксели плана)
// Красные черты — двери, лестницы и прочие проходы в стене; зелёные — открытые проходы; пунктир — скрытый путь;
// стрелка — путь в одну сторону. Сервер не нужен: картинка и разметка читаются с диска.
import { chromium } from 'playwright-core'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const flag = (name, dflt) => { const i = args.indexOf(`--${name}`); if (i < 0) return dflt; const v = args[i + 1]; args.splice(i, 2); return v }
const raw = args.includes('--raw'); if (raw) args.splice(args.indexOf('--raw'), 1)
const scale = Number(flag('scale', 2))
const [cols, rows] = String(flag('tiles', '2x2')).split('x').map(Number)
const boxArg = flag('box', '')
const [id, outArg] = args
if (!id) { console.error('нужен id локации: node tools/qa/plan-overlay.mjs zolotoy-gorod'); process.exit(1) }
const OUT = outArg ?? 'tools/qa/out'
mkdirSync(OUT, { recursive: true })
const W = 1087, H = 1654
const plan = JSON.parse(readFileSync(path.join(root, 'tools', 'plans', `${id}.json`), 'utf8'))
const img = readFileSync(path.join(root, 'public', 'img', 'locations', `${id}.jpg`)).toString('base64')

// область плана: вокруг номеров помещений с полем (рамка страницы и заголовок не нужны)
const pts = Object.values(plan.rooms).map((r) => r.at)
const pad = 110
let [x0, y0, x1, y1] = boxArg ? boxArg.split(',').map(Number) : [
  Math.max(0, Math.min(...pts.map((p) => p[0])) - pad), Math.max(0, Math.min(...pts.map((p) => p[1])) - pad),
  Math.min(W, Math.max(...pts.map((p) => p[0])) + pad), Math.min(H, Math.max(...pts.map((p) => p[1])) + pad),
]

const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
let svg = ''
if (!raw) {
  for (const l of plan.links) {
    const a = plan.rooms[l.a]?.at, b = plan.rooms[l.b]?.at
    if (!a || !b) continue
    const open = l.via === 'проход'
    const color = open ? '#0a9d4a' : '#e0203c'
    svg += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${color}" stroke-width="2.2" stroke-opacity=".75"${l.hidden ? ' stroke-dasharray="6 5"' : ''}${l.oneway ? ' marker-end="url(#arrow)"' : ''}/>`
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2
    if (!open && l.via !== 'дверь') svg += `<text x="${mx}" y="${my - 3}" font-size="9" fill="${color}" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="2.5">${esc(l.via)}${l.side === 'U' || l.side === 'D' ? ` ${l.side}` : ''}</text>`
  }
  for (const [n, r] of Object.entries(plan.rooms)) {
    svg += `<circle cx="${r.at[0]}" cy="${r.at[1]}" r="${Number(n) < 0 ? 7 : 4}" fill="${Number(n) < 0 ? '#1f6feb' : '#e0203c'}" fill-opacity=".8"/>`
    if (Number(n) < 0) svg += `<text x="${r.at[0]}" y="${r.at[1] - 10}" font-size="11" fill="#1f6feb" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="2.5">${n} ${esc(r.kind)}</text>`
  }
  for (const e of plan.entrances) {
    const a = plan.rooms[e.to]?.at
    if (a) svg += `<circle cx="${a[0]}" cy="${a[1]}" r="13" fill="none" stroke="#1f6feb" stroke-width="2.5"/><text x="${a[0]}" y="${a[1] + 28}" font-size="11" fill="#1f6feb" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="2.5">вход: ${esc(e.via)} ${e.heading}</text>`
  }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const tw = (x1 - x0) / cols, th = (y1 - y0) / rows
// фрагменты перекрываются, чтобы дверь на стыке не потерялась
const lap = cols * rows > 1 ? 45 : 0
const files = []
for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
  const bx = Math.max(0, x0 + c * tw - lap), by = Math.max(0, y0 + r * th - lap)
  const bw = Math.min(W, x0 + (c + 1) * tw + lap) - bx, bh = Math.min(H, y0 + (r + 1) * th + lap) - by
  const ctx = await browser.newContext({ viewport: { width: Math.round(bw * scale), height: Math.round(bh * scale) }, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  await page.setContent(`<body style="margin:0;background:#fff;overflow:hidden"><div style="position:relative;width:${W}px;height:${H}px;transform-origin:0 0;transform:scale(${scale}) translate(${-bx}px,${-by}px)">
    <img src="data:image/jpeg;base64,${img}" width="${W}" height="${H}" style="display:block">
    <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="position:absolute;inset:0"><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 10 5 0 10z" fill="#e0203c"/></marker></defs>${svg}</svg></div></body>`)
  await page.waitForFunction(() => [...document.images].every((i) => i.complete))
  const file = `${OUT}/plan-${id}${raw ? '-raw' : ''}${cols * rows > 1 ? `-${r + 1}${c + 1}` : ''}.png`
  await page.screenshot({ path: file })
  files.push(file)
  await ctx.close()
}
await browser.close()
console.log(files.join('\n'))
