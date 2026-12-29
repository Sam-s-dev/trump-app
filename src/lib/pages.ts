// Import des fichiers et rendu des pages.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { Bytes } from './crypto'
import { fold, getDoc, readFile, saveText, words, type Body, type FileRef, type NewFile } from './store'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
const MAX_BYTES = 58 * 1024 * 1024
const MAX_SIDE = 2200

const openPdf = (data: Bytes) =>
  pdfjs.getDocument({
    data: data.slice(), // pdf.js prend possession du tampon
    cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/',
  }).promise

// ── Import ─────────────────────────────────────────────────────────────────
const toJpeg = async (c: HTMLCanvasElement, q = 0.85): Promise<Bytes> => {
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', q))
  if (!blob) throw new Error('Image trop grande pour ce téléphone.')
  return new Uint8Array(await blob.arrayBuffer())
}
function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = Math.round(w)
  c.height = Math.round(h)
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, c.width, c.height)
  return { c, g }
}
export async function importImage(blob: Blob, name: string): Promise<NewFile> {
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(blob)
  } catch {
    throw new Error(`« ${name} » : ce format d’image n’est pas lisible. Utilisez JPEG ou PNG.`)
  }
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
  const { c, g } = canvas(bmp.width * k, bmp.height * k)
  g.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  return { kind: 'image', name, pages: 1, data: await toJpeg(c) }
}

export async function importFile(f: File): Promise<NewFile[]> {
  if (f.size > MAX_BYTES) throw new Error(`« ${f.name} » dépasse 58 Mo.`)
  if (f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|gif|bmp)$/i.test(f.name)) return [await importImage(f, f.name)]
  const data = new Uint8Array(await f.arrayBuffer())
  if (data[0] === 0x25 && data[1] === 0x50) {
    try {
      const pdf = await openPdf(data)
      const pages = pdf.numPages
      void pdf.loadingTask.destroy()
      return [{ kind: 'pdf', name: f.name, pages, data }]
    } catch (e: any) {
      throw new Error(e?.name === 'PasswordException' ? `« ${f.name} » est protégé par un mot de passe.` : `« ${f.name} » est abîmé ou illisible.`)
    }
  }
  if (/\.doc$/i.test(f.name)) throw new Error(`« ${f.name} » : ancien format Word. Enregistrez-le en .docx puis réessayez.`)
  if (data[0] === 0x50 && data[1] === 0x4b && /\.docx$/i.test(f.name)) {
    const { pdf, pages } = await wordToPdf(f)
    return [{ kind: 'pdf', name: f.name, pages, data: pdf }, { kind: 'word', name: f.name, pages: 0, data }]
  }
  throw new Error(`« ${f.name} » : seuls les photos, PDF et Word sont acceptés.`)
}

// ── Word → PDF, entièrement sur le téléphone ───────────────────────────────
interface Sheet { jpg: Bytes; w: number; h: number; pw: number; ph: number; text: string[] }
async function wordToPdf(f: File): Promise<{ pdf: Bytes; pages: number }> {
  const { renderAsync } = await import('docx-preview')
  const host = document.createElement('div')
  const styles = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:max-content'
  document.body.append(host)
  host.append(styles)
  const body = host.appendChild(document.createElement('div'))
  try {
    await renderAsync(f, body, styles, { inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: false, useBase64URL: true })
    await document.fonts.ready
    await Promise.all([...body.querySelectorAll('img')].map((i) => i.decode().catch(() => {})))
    const css = [...styles.querySelectorAll('style')].map((s) => s.textContent).join('\n')
    const out: Sheet[] = []
    for (const sec of body.querySelectorAll<HTMLElement>('section')) {
      const box = sec.getBoundingClientRect()
      const cs = getComputedStyle(sec)
      const w = box.width
      const pageH = parseFloat(cs.minHeight) || w * Math.SQRT2
      const margin = Math.min(parseFloat(cs.paddingTop) || 48, 96)
      const lines = lineBoxes(sec, box.top)
      const xml = new XMLSerializer().serializeToString(sec)
      for (let top = 0, first = true; first || top < box.height - 4; first = false) {
        const head = first ? 0 : margin
        const room = pageH - head
        let end = top + room
        if (end < box.height - 1) {
          // Ne jamais couper une ligne en deux : on remonte au-dessus de celle qui dépasse.
          for (const l of lines) if (l.top < end && l.bottom > end && l.top > top + room * 0.5) end = l.top
          if (!lines.some((l) => l.top >= end - 1)) end = box.height
        } else end = box.height
        const text = lines.filter((l) => l.text && l.top >= top - 1 && l.top < end - 1).reverse().map((l) => l.text!)
        out.push({ ...(await slice(xml, css, w, Math.min(end - top, room), top, pageH, head)), text })
        if (end >= box.height) break
        top = end
      }
    }
    if (!out.length) throw new Error('vide')
    return { pdf: imagesToPdf(out), pages: out.length }
  } catch (e) {
    console.error(e)
    throw new Error(`« ${f.name} » n’a pas pu être converti. Enregistrez-le en PDF puis réessayez.`)
  } finally {
    host.remove()
  }
}
function lineBoxes(el: HTMLElement, y0: number) {
  const out: { top: number; bottom: number; text?: string }[] = []
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const r = document.createRange()
  while (walk.nextNode()) {
    r.selectNodeContents(walk.currentNode)
    const boxes = [...r.getClientRects()].filter((b) => b.height)
    const s = walk.currentNode.nodeValue ?? ''
    if (boxes.length < 2) { if (boxes[0]) out.push({ top: boxes[0].top - y0, bottom: boxes[0].bottom - y0, text: s }); continue }
    for (const b of boxes) out.push({ top: b.top - y0, bottom: b.bottom - y0 })
    // Paragraphe sur plusieurs lignes : chaque mot est rattaché à sa ligne, pour retrouver la bonne page.
    let line: { top: number; bottom: number; text: string } | null = null
    for (const m of s.matchAll(/\S+\s*/g)) {
      r.setStart(walk.currentNode, m.index)
      r.setEnd(walk.currentNode, m.index + 1)
      const b = r.getBoundingClientRect()
      if (!line || Math.abs(b.top - y0 - line.top) > 2) out.push((line = { top: b.top - y0, bottom: b.bottom - y0, text: '' }))
      line.text += m[0]
    }
  }
  for (const i of el.querySelectorAll('img, svg')) {
    const b = i.getBoundingClientRect()
    out.push({ top: b.top - y0, bottom: b.bottom - y0 })
  }
  return out.sort((a, b) => b.top - a.top)
}
async function slice(xml: string, css: string, w: number, h: number, top: number, pageH: number, head: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="${-top}" width="${w}" height="${top + h}"><div xmlns="http://www.w3.org/1999/xhtml"><style>${css.replace(/&/g, '&amp;').replace(/</g, '&lt;')} section{margin:0!important;box-shadow:none!important}</style>${xml}</div></foreignObject></svg>`
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await img.decode()
  const k = 2
  const { c, g } = canvas(w * k, pageH * k)
  g.drawImage(img, 0, head * k, w * k, h * k)
  return { jpg: await toJpeg(c, 0.88), w: c.width, h: c.height, pw: w * 0.75, ph: pageH * 0.75 }
}
/** Texte invisible posé sous l'image, pour que la recherche trouve les mots des documents Word. */
const ANSI: Record<string, number> = { '€': 128, '…': 133, 'Œ': 140, '‘': 145, '’': 146, '“': 147, '”': 148, '–': 150, '—': 151, 'œ': 156 }
const hex = (s: string) => [...s.normalize('NFC')].map((c) => { const n = ANSI[c] ?? c.charCodeAt(0); return (n < 256 && n >= 32 ? n : 32).toString(16).padStart(2, '0') }).join('')
function imagesToPdf(list: Sheet[]): Bytes {
  const te = new TextEncoder()
  const parts: Uint8Array[] = []
  const offs: number[] = []
  let len = 0
  const put = (x: string | Uint8Array) => {
    const b = typeof x === 'string' ? te.encode(x) : x
    parts.push(b)
    len += b.length
  }
  const obj = (n: number, f: () => void) => {
    offs[n] = len
    put(`${n} 0 obj\n`)
    f()
    put('\nendobj\n')
  }
  put('%PDF-1.4\n')
  obj(1, () => put('<</Type/Catalog/Pages 2 0 R>>'))
  obj(2, () => put(`<</Type/Pages/Count ${list.length}/Kids[${list.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`))
  list.forEach((p, i) => {
    const n = 3 + i * 3
    const draw = `q ${p.pw.toFixed(2)} 0 0 ${p.ph.toFixed(2)} 0 0 cm /I Do Q BT 3 Tr /F 6 Tf 7 TL 20 ${(p.ph - 20).toFixed(0)} Td ${p.text.map((t) => `<${hex(t + ' ')}> Tj T*`).join(' ')} ET`
    obj(n, () => put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${p.pw.toFixed(2)} ${p.ph.toFixed(2)}]/Contents ${n + 1} 0 R/Resources<</XObject<</I ${n + 2} 0 R>>/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>>>>>>>`))
    obj(n + 1, () => put(`<</Length ${draw.length}>>stream\n${draw}\nendstream`))
    obj(n + 2, () => {
      put(`<</Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${p.jpg.length}>>stream\n`)
      put(p.jpg)
      put('\nendstream')
    })
  })
  const xref = len
  const n = list.length * 3 + 3
  put(`xref\n0 ${n}\n0000000000 65535 f \n${offs.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size ${n}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`)
  const out = new Uint8Array(len)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

// ── Recadrage : redresse une feuille photographiée de travers ──────────────
export type Quad = [number, number][] // 4 coins (0..1) : haut gauche, haut droit, bas droit, bas gauche
export async function straighten(data: Bytes, q: Quad, turns: number): Promise<Bytes> {
  const bmp = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }))
  const src = canvas(bmp.width, bmp.height)
  src.g.drawImage(bmp, 0, 0)
  const p = q.map(([x, y]) => [x * (bmp.width - 1), y * (bmp.height - 1)])
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const w = Math.max(8, Math.round(Math.max(dist(p[0], p[1]), dist(p[3], p[2]))))
  const h = Math.max(8, Math.round(Math.max(dist(p[0], p[3]), dist(p[1], p[2]))))
  // Homographie du carré unité vers les quatre coins.
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = p
  const dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3
  const dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3
  const det = dx1 * dy2 - dx2 * dy1 || 1e-9
  const g = (sx * dy2 - dx2 * sy) / det, hh = (dx1 * sy - sx * dy1) / det
  const a = x1 - x0 + g * x1, b = x3 - x0 + hh * x3, d = y1 - y0 + g * y1, e = y3 - y0 + hh * y3
  const S = src.g.getImageData(0, 0, bmp.width, bmp.height)
  const out = canvas(w, h)
  const D = out.g.createImageData(w, h)
  const s = S.data, t = D.data, W = bmp.width, H = bmp.height
  for (let j = 0, o = 0; j < h; j++) {
    const v = j / (h - 1)
    for (let i = 0; i < w; i++, o += 4) {
      const u = i / (w - 1)
      const z = g * u + hh * v + 1
      const X = Math.min(W - 1.001, Math.max(0, (a * u + b * v + x0) / z))
      const Y = Math.min(H - 1.001, Math.max(0, (d * u + e * v + y0) / z))
      const xi = X | 0, yi = Y | 0, fx = X - xi, fy = Y - yi, k = (yi * W + xi) * 4, k2 = k + W * 4
      for (let c = 0; c < 3; c++)
        t[o + c] = (s[k + c] * (1 - fx) + s[k + 4 + c] * fx) * (1 - fy) + (s[k2 + c] * (1 - fx) + s[k2 + 4 + c] * fx) * fy
      t[o + 3] = 255
    }
  }
  out.g.putImageData(D, 0, 0)
  bmp.close()
  if (turns % 4 === 0) return toJpeg(out.c)
  const side = turns % 2 === 1
  const r = canvas(side ? h : w, side ? w : h)
  r.g.translate(r.c.width / 2, r.c.height / 2)
  r.g.rotate((turns * Math.PI) / 2)
  r.g.drawImage(out.c, -w / 2, -h / 2)
  return toJpeg(r.c)
}

// ── Lecture ────────────────────────────────────────────────────────────────
export interface PageRef { key: string; file: FileRef; index: number }
export const pagesOf = (b: Body): PageRef[] =>
  b.files.filter((f) => f.kind === 'image' || f.kind === 'pdf').flatMap((f) => Array.from({ length: f.pages }, (_, i) => ({ key: `${f.id}:${i}`, file: f, index: i })))
export const countPages = (b: Body | null) => b?.files.reduce((n, f) => n + f.pages, 0) ?? 0

/** Un livre ouvert. Les PDF restent ouverts ; chaque page n'est dessinée que lorsqu'on s'en approche. */
export class OpenBook {
  private pdfs = new Map<string, Promise<PDFDocumentProxy>>()
  private closed = false
  constructor(private docId: string) {}
  private pdf(id: string) {
    let p = this.pdfs.get(id)
    if (!p) {
      p = readFile(this.docId, id).then(openPdf)
      p.catch(() => this.pdfs.delete(id))
      this.pdfs.set(id, p)
    }
    return p
  }
  /** Dessine la page dans `c` et renvoie son rapport hauteur / largeur. */
  async draw(p: PageRef, c: HTMLCanvasElement, width: number, signal: AbortSignal): Promise<number> {
    if (p.file.kind === 'image') {
      const bytes = await readFile(this.docId, p.file.id)
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
      if (!signal.aborted) {
        const k = Math.min(1, width / bmp.width)
        c.width = Math.round(bmp.width * k)
        c.height = Math.round(bmp.height * k)
        c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
      }
      const r = bmp.height / bmp.width
      bmp.close()
      return r
    }
    const page = await (await this.pdf(p.file.id)).getPage(p.index + 1)
    const base = page.getViewport({ scale: 1 })
    const ratio = base.height / base.width
    if (signal.aborted) return ratio
    const viewport = page.getViewport({ scale: width / base.width })
    c.width = Math.round(viewport.width)
    c.height = Math.round(viewport.height)
    const task = page.render({ canvas: c, viewport })
    const stop = () => task.cancel()
    signal.addEventListener('abort', stop)
    try {
      await task.promise
    } catch (e: any) {
      if (e?.name !== 'RenderingCancelledException') throw e
    } finally {
      signal.removeEventListener('abort', stop)
      page.cleanup()
    }
    return ratio
  }
  /** Sommaire contenu dans les PDF, en numéros de page du livre. */
  async outline(pages: PageRef[]): Promise<{ label: string; page: number; depth: number }[]> {
    const out: { label: string; page: number; depth: number }[] = []
    const files = [...new Set(pages.map((p) => p.file))]
    for (const f of files) {
      const start = pages.findIndex((p) => p.file === f)
      if (files.length > 1) out.push({ label: f.name.replace(/\.\w+$/, ''), page: start, depth: 0 })
      if (f.kind !== 'pdf' || this.closed) continue
      const pdf = await this.pdf(f.id)
      const walk = async (items: any[], depth: number) => {
        for (const it of items) {
          if (out.length > 400) return
          try {
            const dest = typeof it.dest === 'string' ? await pdf.getDestination(it.dest) : it.dest
            if (dest) {
              const i = typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0])
              out.push({ label: it.title.trim(), page: start + i, depth })
            }
          } catch {
            // entrée de sommaire cassée dans le PDF : on l'ignore
          }
          if (it.items?.length && depth < 2) await walk(it.items, depth + 1)
        }
      }
      await walk((await pdf.getOutline()) ?? [], files.length > 1 ? 1 : 0)
    }
    return out
  }
  close() {
    this.closed = true
    for (const p of this.pdfs.values()) p.then((d) => d.loadingTask.destroy()).catch(() => {})
    this.pdfs.clear()
  }
}

// ── Mots des documents, pour la recherche ──────────────────────────────────
const sigOf = (b: Body) => b.files.filter((f) => f.kind === 'pdf').map((f) => f.id).join()
const jobs = new Map<string, Promise<void>>()
/** Prépare le texte d'un dossier : relu s'il existe déjà, sinon extrait une seule fois puis gardé chiffré. */
export function prepareText(id: string): Promise<void> {
  const d = getDoc(id)
  if (!d?.body || words.get(id)?.sig === sigOf(d.body)) return Promise.resolve()
  const busy = jobs.get(id)
  if (busy) return busy
  const job = readText(id, d.body).finally(() => jobs.delete(id))
  jobs.set(id, job)
  return job
}
async function readText(id: string, body: Body) {
  const sig = sigOf(body)
  const pages = pagesOf(body)
  let texts: Record<string, string> = {}
  const ready = body.files.find((f) => f.kind === 'text' && f.name === sig)
  if (ready) texts = JSON.parse(new TextDecoder().decode(await readFile(id, ready.id)))
  else if (sig) {
    for (const f of body.files.filter((x) => x.kind === 'pdf')) {
      const pdf = await openPdf(await readFile(id, f.id))
      try {
        for (let i = 0; i < pdf.numPages; i++) {
          if (!getDoc(id)?.body) return // verrouillé ou supprimé entre-temps
          const page = await pdf.getPage(i + 1)
          const c = await page.getTextContent()
          const t = c.items.map((x) => ('str' in x ? x.str + (x.hasEOL ? ' ' : '') : '')).join('')
          texts[`${f.id}:${i}`] = t.replace(/-\s+(?=\p{Ll})/gu, '').replace(/\s+/g, ' ').trim().normalize('NFC')
          page.cleanup()
        }
      } finally {
        void pdf.loadingTask.destroy()
      }
    }
    const now = getDoc(id)?.body
    if (!now || sigOf(now) !== sig) return
    await saveText(id, sig, new TextEncoder().encode(JSON.stringify(texts)) as Bytes)
  }
  if (!getDoc(id)?.body) return
  words.set(id, { sig, pages: pages.map((p) => { const raw = texts[p.key] ?? ''; return { key: p.key, raw, low: fold(raw) } }) })
}
