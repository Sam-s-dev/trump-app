import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
const out = process.argv[2], html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0}</style></head><body>' + readFileSync('maquettes/chartes.html', 'utf8')
const b = await chromium.launch({ executablePath: process.argv[3] })
const go = async (w, h, name, act) => { const p = await b.newPage({ viewport: { width: w, height: h } }); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); await p.setContent(html, { waitUntil: 'load' }); await p.waitForTimeout(600); if (act) await act(p); await p.screenshot({ path: `${out}/${name}.png` }); console.log(name, 'débordement', await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), errs) ; await p.close() }
const each = async (p, f) => { for (const k of ['a', 'b', 'c']) await f(p.locator('.ph.' + k)) }
await Promise.all([
  go(1280, 1150, 'home'),
  go(390, 844, 'mobile'),
  go(1280, 1000, 'doc', async (p) => { await each(p, async (l) => { await l.locator('[data-go=doc]').first().click(); await p.waitForTimeout(600) }); await p.locator('.ph.a [data-done]').click(); await p.waitForTimeout(1500); await p.locator('.ph.a [data-x]').last().click() }),
  go(1280, 1000, 'book', async (p) => { await each(p, async (l) => { await l.locator('[data-go=doc]').first().click(); await p.waitForTimeout(600); await l.locator('[data-go=book]').last().click(); await p.waitForTimeout(600) }); await p.locator('.ph.c [data-turn="1"]').click(); await p.waitForTimeout(800); console.log('page', await p.locator('.ph.c .pn').textContent()); const s = await p.locator('.ph.b .stage').boundingBox(); await p.mouse.move(s.x + s.width - 20, s.y + 200); await p.mouse.down(); await p.mouse.move(s.x + s.width * .6, s.y + 200, { steps: 5 }) }),
])
await b.close()
