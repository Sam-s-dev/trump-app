import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { OpenBook, pagesOf, type PageRef } from '../lib/pages'
import { update, useDocs, type Annot, type Doc, type PostIt, type Stroke } from '../lib/store'
import { attempt, Btn, Icon, IconBtn, nav, Sheet, Top, useBack } from './kit'
import { Locked } from './Lock'

type Tool = 'pen' | 'hl' | 'note' | 'erase'
const INKS = ['#1a201e', '#21392f', '#2b3a52', '#6b2f38']
const PAPERS = ['#f1efe3', '#e3ebe6', '#e4e8ee', '#efe5e5']
const EMPTY: Annot = { notes: [], strokes: [] }

export function BookScreen({ id, page }: { id: string; page?: number }) {
  const doc = useDocs().find((d) => d.id === id)
  if (!doc) return null
  if (!doc.body) return <><Top title={doc.num} onBack={nav.back} /><Locked /></>
  return <Reader doc={doc as Doc & { body: NonNullable<Doc['body']> }} page={page} />
}

function Reader({ doc, page }: { doc: Doc & { body: NonNullable<Doc['body']> }; page?: number }) {
  const pages = useMemo(() => pagesOf(doc.body), [doc.body.files])
  const N = pages.length
  const book = useMemo(() => new OpenBook(doc.id), [doc.id])
  useEffect(() => () => book.close(), [book])

  const [cur, setCur] = useState(() => Math.min(page ?? doc.body.lastPage, Math.max(0, N - 1)))
  const [full, setFull] = useState(false)
  const [tool, setTool] = useState<Tool | null>(null)
  const [annotate, setAnnotate] = useState(false)
  const [ink, setInk] = useState(INKS[0])
  const [toc, setToc] = useState(false)
  const [note, setNote] = useState<{ page: string; note: PostIt; isNew: boolean } | null>(null)
  const [slide, setSlide] = useState<number | null>(null)
  useBack(() => setFull(false), full)
  useBack(() => stopAnnotate(), annotate)
  const stopAnnotate = () => { setAnnotate(false); setTool(null) }

  // Reprise à la dernière page lue.
  const saved = useRef(doc.body.lastPage)
  useEffect(() => {
    if (cur === saved.current) return
    const t = setTimeout(() => {
      saved.current = cur
      void update(doc.id, null, (d) => void (d.body.lastPage = cur)).catch(() => {})
    }, 1200)
    return () => clearTimeout(t)
  }, [cur, doc.id])
  const live = useRef(cur)
  live.current = cur
  useEffect(() => () => {
    if (live.current !== saved.current) void update(doc.id, null, (d) => void (d.body.lastPage = live.current)).catch(() => {})
  }, [doc.id])

  const marked = doc.body.marks.find((m) => m.page === cur)
  const toggleMark = () =>
    attempt(update(doc.id, null, (d) => {
      d.body.marks = marked ? d.body.marks.filter((m) => m.page !== cur) : [...d.body.marks, { page: cur, label: '' }].sort((a, b) => a.page - b.page)
    }))
  const annot = (key: string, what: string | null, fn: (a: Annot) => void) =>
    attempt(update(doc.id, what, (d) => {
      const a = (d.body.annots[key] ??= { notes: [], strokes: [] })
      fn(a)
      if (!a.notes.length && !a.strokes.length) delete d.body.annots[key]
    }))
  const key = pages[cur]?.key
  const strokes = key ? (doc.body.annots[key]?.strokes ?? []) : []

  if (!N) return <><Top title={doc.body.title} onBack={nav.back} /><p className="main soft">Ce dossier ne contient pas encore de page.</p></>
  const shown = slide ?? cur
  return (
    <div className={'reader' + (full ? ' full' : '')}>
      <Top title={doc.body.title} onBack={nav.back}>
        <IconBtn n="mark" label={marked ? 'Retirer le marque-page' : 'Ajouter un marque-page'} on={!!marked} fill={!!marked} onClick={toggleMark} />
        <IconBtn n="list" label="Sommaire" onClick={() => setToc(true)} />
      </Top>
      <Stage
        pages={pages} cur={cur} setCur={setCur} book={book} annots={doc.body.annots} tool={tool} ink={ink} onTap={() => !annotate && setFull((f) => !f)}
        onStroke={(k, s) => annot(k, null, (a) => void a.strokes.push(s))}
        onErase={(k, i) => annot(k, null, (a) => void a.strokes.splice(i, 1))}
        onNote={(k, n, isNew) => setNote({ page: k, note: n, isNew })}
      />
      <footer className="bar">
        {annotate ? (
          <>
            <div className="inks">{(tool === 'note' ? PAPERS : INKS).map((c) => <button key={c} type="button" aria-label="Couleur" aria-pressed={ink === c} style={{ background: c }} onClick={() => setInk(c)} />)}</div>
            <div className="tools">
              <IconBtn n="pen" label="Stylo" on={tool === 'pen'} onClick={() => { setTool('pen'); setInk(INKS[0]) }} />
              <IconBtn n="high" label="Surligneur" on={tool === 'hl'} onClick={() => { setTool('hl'); setInk(INKS[1]) }} />
              <IconBtn n="note" label="Post-it" on={tool === 'note'} onClick={() => { setTool('note'); setInk(PAPERS[0]) }} />
              <IconBtn n="eraser" label="Gomme" on={tool === 'erase'} onClick={() => setTool('erase')} />
              <IconBtn n="undo" label="Annuler le dernier trait" disabled={!strokes.length} onClick={() => annot(key, null, (a) => void a.strokes.pop())} />
              <button type="button" className="link" onClick={stopAnnotate}>Terminé</button>
            </div>
          </>
        ) : (
          <>
            <input type="range" aria-label="Aller à la page" min={1} max={N} value={shown + 1} disabled={N < 2}
              onChange={(e) => setSlide(+e.target.value - 1)}
              onPointerUp={() => { if (slide !== null) { setCur(slide); setSlide(null) } }}
              onKeyUp={() => { if (slide !== null) { setCur(slide); setSlide(null) } }} />
            <div className="tools">
              <IconBtn n="back" label="Page précédente" disabled={cur === 0} onClick={() => turnRef.current(-1)} />
              <span className="pn">{shown + 1} / {N}</span>
              <IconBtn n="edit" label="Annoter" onClick={() => { setAnnotate(true); setTool('pen'); setInk(INKS[0]) }} />
              <IconBtn n="next" label="Page suivante" disabled={cur === N - 1} onClick={() => turnRef.current(1)} />
            </div>
          </>
        )}
      </footer>
      {toc && <Toc doc={doc} pages={pages} book={book} cur={cur} go={(p) => { setCur(p); setToc(false) }} onClose={() => setToc(false)} />}
      {note && (
        <NoteSheet note={note.note} isNew={note.isNew} onClose={() => setNote(null)}
          onSave={(n) => { void annot(note.page, note.isNew ? 'Post-it ajouté' : null, (a) => { a.notes = [...a.notes.filter((x) => x.id !== n.id), n] }); setNote(null) }}
          onDelete={() => { void annot(note.page, 'Post-it retiré', (a) => { a.notes = a.notes.filter((x) => x.id !== note.note.id) }); setNote(null) }} />
      )}
    </div>
  )
}
const turnRef: { current: (dir: 1 | -1) => void } = { current: () => {} }

function NoteSheet({ note, isNew, onSave, onDelete, onClose }: { note: PostIt; isNew: boolean; onSave: (n: PostIt) => void; onDelete: () => void; onClose: () => void }) {
  const [t, set] = useState(note.text)
  return (
    <Sheet title="Post-it" onClose={onClose}>
      <textarea autoFocus rows={4} maxLength={1000} value={t} aria-label="Texte du post-it" style={{ background: note.color }} onChange={(e) => set(e.target.value)} />
      <Btn kind="p" disabled={!t.trim()} onClick={() => onSave({ ...note, text: t.trim() })}>Enregistrer</Btn>
      {!isNew && <Btn kind="danger" onClick={onDelete}>Retirer ce post-it</Btn>}
    </Sheet>
  )
}

function Toc({ doc, pages, book, cur, go, onClose }: { doc: Doc; pages: PageRef[]; book: OpenBook; cur: number; go: (p: number) => void; onClose: () => void }) {
  const [out, setOut] = useState<{ label: string; page: number; depth: number }[] | null>(null)
  useEffect(() => {
    let on = true
    book.outline(pages).then((o) => on && setOut(o), () => on && setOut([]))
    return () => { on = false }
  }, [book, pages])
  const marks = doc.body!.marks
  const noted = pages.flatMap((p, i) => { const n = doc.body!.annots[p.key]?.notes ?? []; return n.map((x) => ({ page: i, text: x.text })) })
  const row = (page: number, label: string, k: string, depth = 0) => (
    <button key={k} type="button" className="row" style={{ paddingLeft: depth * 16 }} onClick={() => go(page)} aria-current={page === cur ? 'page' : undefined}>
      <span><strong>{label}</strong></span><span className="nb">{page + 1}</span>
    </button>
  )
  return (
    <Sheet title="Sommaire" onClose={onClose}>
      <div className="scroll">
        {marks.length > 0 && <><h3>Marque-pages</h3>{marks.map((m) => row(m.page, m.label || `Page ${m.page + 1}`, 'm' + m.page))}</>}
        {noted.length > 0 && <><h3>Post-it</h3>{noted.map((n, i) => row(n.page, n.text, 'n' + i))}</>}
        <h3>Chapitres</h3>
        {out === null ? <p className="soft">Lecture du sommaire…</p> : out.length ? out.map((o, i) => row(o.page, o.label, 'o' + i, o.depth)) : <p className="soft">Ce document n’a pas de chapitres. Utilisez les marque-pages pour repérer vos passages.</p>}
      </div>
    </Sheet>
  )
}

// ── La scène : pages qui se tournent, zoom, dessin ─────────────────────────
interface StageProps {
  pages: PageRef[]; cur: number; setCur: (n: number) => void; book: OpenBook; annots: Record<string, Annot>; tool: Tool | null; ink: string
  onTap: () => void; onStroke: (key: string, s: Stroke) => void; onErase: (key: string, i: number) => void; onNote: (key: string, n: PostIt, isNew: boolean) => void
}
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

function Stage(p: StageProps) {
  const { pages, cur, setCur, book } = p
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const ratios = useRef(new Map<string, number>())
  const [, bump] = useState(0)
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])
  const onRatio = useCallback((k: string, r: number) => {
    if (ratios.current.get(k) !== r) { ratios.current.set(k, r); bump((x) => x + 1) }
  }, [])

  const [turn, setTurn] = useState<1 | -1 | 0>(0) // sens de la page en train de tourner
  const leaf = useRef<HTMLDivElement>(null)
  const angle = useRef(0)
  const setAngle = (a: number) => {
    angle.current = a
    if (leaf.current) leaf.current.style.transform = `rotateY(${a}deg)`
  }
  const view = useRef({ z: 1, x: 0, y: 0 })
  const zoomer = useRef<HTMLDivElement>(null)
  const applyView = (animate = false) => {
    const v = view.current
    const mx = (size.w * (v.z - 1)) / 2, my = (size.h * (v.z - 1)) / 2
    v.x = Math.max(-mx, Math.min(mx, v.x))
    v.y = Math.max(-my, Math.min(my, v.y))
    const el = zoomer.current!
    el.style.transition = animate ? 'transform .25s' : ''
    el.style.transform = v.z === 1 ? '' : `translate(${v.x}px,${v.y}px) scale(${v.z})`
  }
  useEffect(() => { view.current = { z: 1, x: 0, y: 0 }; if (zoomer.current) applyView() }, [cur]) // eslint-disable-line

  const busy = useRef(false)
  const can = (d: number) => cur + d >= 0 && cur + d < pages.length
  const finish = (dir: 1 | -1, ok: boolean) => {
    const to = (dir === 1) === ok ? -180 : 0
    const from = angle.current
    busy.current = true
    const done = () => {
      busy.current = false
      if (ok) setCur(cur + dir)
      setTurn(0)
    }
    if (still() || !leaf.current) return done()
    const a = leaf.current.animate([{ transform: `rotateY(${from}deg)` }, { transform: `rotateY(${to}deg)` }], { duration: Math.max(160, Math.abs(to - from) * 2.6), easing: 'cubic-bezier(.3,.6,.3,1)', fill: 'forwards' })
    a.onfinish = done
    a.oncancel = done
  }
  const pendingTurn = useRef<1 | -1 | 0>(0)
  const doTurn = (dir: 1 | -1) => {
    if (busy.current || turn || !can(dir)) return
    angle.current = dir === 1 ? 0 : -180
    pendingTurn.current = dir
    setTurn(dir)
  }
  turnRef.current = doTurn
  useLayoutEffect(() => {
    if (!turn) return
    setAngle(angle.current)
    if (pendingTurn.current) {
      pendingTurn.current = 0
      finish(turn, true)
    }
  }, [turn]) // eslint-disable-line
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input,textarea')) return
      if (e.key === 'ArrowRight') turnRef.current(1)
      if (e.key === 'ArrowLeft') turnRef.current(-1)
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [])

  // Gestes
  const pts = useRef(new Map<number, { x: number; y: number }>())
  const g = useRef<{ mode: 'wait' | 'turn' | 'pan' | 'pinch' | 'draw' | 'dead'; x: number; y: number; dir: 1 | -1; d0: number; z0: number; vx: number; vy: number; t: number } | null>(null)
  const lastTap = useRef(0)
  const tapTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [draft, setDraft] = useState<Stroke | null>(null)
  const draftRef = useRef<Stroke | null>(null)
  const pageKey = pages[cur].key
  /** Position dans la page, en millièmes de sa largeur : indépendante de la taille d'écran. */
  const onPage = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.querySelector('.leafset [data-role=cur] .sheetpage')!.getBoundingClientRect()
    return { x: ((e.clientX - r.x) / r.width) * 1000, y: ((e.clientY - r.y) / r.width) * 1000, in: e.clientX >= r.x && e.clientX <= r.right && e.clientY >= r.y && e.clientY <= r.bottom }
  }
  const erase = (e: React.PointerEvent) => {
    const q = onPage(e)
    const st = p.annots[pageKey]?.strokes ?? []
    for (let i = st.length - 1; i >= 0; i--)
      for (let j = 0; j < st[i].pts.length; j += 2)
        if (Math.hypot(st[i].pts[j] - q.x, st[i].pts[j + 1] - q.y) < 22) return p.onErase(pageKey, i)
  }
  const down = (e: React.PointerEvent) => {
    if (busy.current || (e.target as HTMLElement).closest('.postit')) return
    box.current!.setPointerCapture(e.pointerId)
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()]
      if (g.current?.mode === 'turn') return
      draftRef.current = null
      setDraft(null)
      g.current = { mode: 'pinch', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dir: 1, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: view.current.z, vx: view.current.x, vy: view.current.y, t: 0 }
      return
    }
    if (pts.current.size > 2) return
    g.current = { mode: 'wait', x: e.clientX, y: e.clientY, dir: 1, d0: 0, z0: 1, vx: view.current.x, vy: view.current.y, t: Date.now() }
    if (p.tool === 'pen' || p.tool === 'hl') {
      const q = onPage(e)
      g.current.mode = q.in ? 'draw' : 'dead'
      draftRef.current = { color: p.ink, width: p.tool === 'hl' ? 26 : 3.5, hl: p.tool === 'hl', pts: [q.x, q.y] }
    } else if (p.tool === 'erase') {
      g.current.mode = 'draw'
      erase(e)
    }
  }
  const move = (e: React.PointerEvent) => {
    const s = g.current
    if (!s || !pts.current.has(e.pointerId)) return
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const dx = e.clientX - s.x, dy = e.clientY - s.y
    if (s.mode === 'pinch') {
      if (pts.current.size < 2) return
      const [a, b] = [...pts.current.values()]
      const r = box.current!.getBoundingClientRect()
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2
      const z = Math.min(5, Math.max(1, (s.z0 * Math.hypot(a.x - b.x, a.y - b.y)) / s.d0))
      const k = z / s.z0
      view.current = { z, x: (a.x + b.x) / 2 - cx - (s.x - cx - s.vx) * k, y: (a.y + b.y) / 2 - cy - (s.y - cy - s.vy) * k }
      return applyView()
    }
    if (s.mode === 'draw') {
      if (p.tool === 'erase') return erase(e)
      const d = draftRef.current
      if (!d) return
      const q = onPage(e)
      if (Math.hypot(q.x - d.pts.at(-2)!, q.y - d.pts.at(-1)!) < 3) return
      draftRef.current = { ...d, pts: [...d.pts, Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10] }
      return setDraft(draftRef.current)
    }
    if (s.mode === 'wait') {
      if (Math.hypot(dx, dy) < 8) return
      if (view.current.z > 1) s.mode = 'pan'
      else if (p.tool || Math.abs(dx) < Math.abs(dy)) s.mode = 'dead'
      else {
        s.dir = dx < 0 ? 1 : -1
        if (!can(s.dir)) s.mode = 'dead'
        else {
          s.mode = 'turn'
          angle.current = s.dir === 1 ? 0 : -180
          setTurn(s.dir)
        }
      }
    }
    if (s.mode === 'pan') {
      view.current.x = s.vx + dx
      view.current.y = s.vy + dy
      applyView()
    }
    if (s.mode === 'turn') {
      const k = Math.min(1, Math.max(0, (-s.dir * dx) / (size.w * 0.9)))
      setAngle(s.dir === 1 ? -180 * k : -180 + 180 * k)
    }
  }
  const up = (e: React.PointerEvent) => {
    const s = g.current
    pts.current.delete(e.pointerId)
    if (!s) return
    if (s.mode === 'pinch') {
      if (pts.current.size === 0) g.current = null
      if (view.current.z < 1.08) { view.current = { z: 1, x: 0, y: 0 }; applyView(true) }
      return
    }
    g.current = null
    if (s.mode === 'draw') {
      const d = draftRef.current
      draftRef.current = null
      setDraft(null)
      if (d && d.pts.length > 3 && e.type === 'pointerup') p.onStroke(pageKey, d)
      return
    }
    if (s.mode === 'turn') {
      const k = Math.abs((s.dir === 1 ? 0 : -180) - angle.current) / 180
      const flick = Date.now() - s.t < 300 && k > 0.06
      return finish(s.dir, e.type === 'pointerup' && (k > 0.28 || flick))
    }
    if (s.mode !== 'wait' || e.type !== 'pointerup') return
    if (p.tool === 'note') {
      const q = onPage(e)
      if (q.in) p.onNote(pageKey, { id: crypto.randomUUID(), x: q.x, y: q.y, text: '', color: p.ink }, true)
      return
    }
    if (p.tool) return
    clearTimeout(tapTimer.current)
    if (Date.now() - lastTap.current < 300) {
      lastTap.current = 0
      const r = box.current!.getBoundingClientRect()
      view.current = view.current.z > 1 ? { z: 1, x: 0, y: 0 } : { z: 2.4, x: -(e.clientX - r.x - r.width / 2) * 1.4, y: -(e.clientY - r.y - r.height / 2) * 1.4 }
      return applyView(true)
    }
    lastTap.current = Date.now()
    const r = box.current!.getBoundingClientRect()
    const f = (e.clientX - r.x) / r.width
    tapTimer.current = setTimeout(() => {
      if (view.current.z === 1 && f < 0.22) turnRef.current(-1)
      else if (view.current.z === 1 && f > 0.78) turnRef.current(1)
      else p.onTap()
    }, 300)
  }
  useEffect(() => () => clearTimeout(tapTimer.current), [])

  const flying = turn === 1 ? cur : turn === -1 ? cur - 1 : -1
  const under = turn === 1 ? cur + 1 : cur
  const near = [cur - 1, cur, cur + 1, cur + 2].filter((i) => i >= 0 && i < pages.length)
  const read = pages.length > 1 ? cur / (pages.length - 1) : 0
  const thick = Math.min(9, 1 + pages.length / 25)
  const paper = (i: number) => (
    <Page key={pages[i].key} page={pages[i]} book={book} size={size} ratio={ratios.current.get(pages[i].key) ?? ratios.current.get(pages[cur].key) ?? Math.SQRT2} onRatio={onRatio}
      annot={p.annots[pages[i].key] ?? EMPTY} draft={i === cur ? draft : null} onNote={(n) => p.onNote(pages[i].key, n, false)} edges={i === under && !turn ? [read * thick, (1 - read) * thick] : null} />
  )
  return (
    <div className={'stage' + (p.tool ? ' tool' : '')} ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div className="leafset" ref={zoomer}>
        {size.w > 0 && near.map((i) => (
          <div key={pages[i].key} data-role={i === cur ? 'cur' : undefined} ref={i === flying ? leaf : undefined} className={'leaf' + (i === flying ? ' fly' : i === under ? ' under' : ' off')}
            style={i === flying ? undefined : { transform: 'none' }}>
            {paper(i)}
          </div>
        ))}
      </div>
    </div>
  )
}

function Page({ page, book, size, ratio, onRatio, annot, draft, onNote, edges }: { page: PageRef; book: OpenBook; size: { w: number; h: number }; ratio: number; onRatio: (k: string, r: number) => void; annot: Annot; draft: Stroke | null; onNote: (n: PostIt) => void; edges: [number, number] | null }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [state, setState] = useState<'load' | 'ok' | string>('load')
  const w = Math.max(40, Math.min(size.w - 24, (size.h - 8) / ratio))
  const px = Math.round(Math.min(2000, (size.w - 24) * Math.min(3, Math.max(2, devicePixelRatio))) / 100) * 100
  const [tries, retry] = useState(0)
  useEffect(() => {
    const ac = new AbortController()
    // On dessine hors écran puis on échange : jamais de page à moitié peinte.
    const tmp = document.createElement('canvas')
    book.draw(page, tmp, px, ac.signal).then((r) => {
      if (ac.signal.aborted || !ref.current) return
      ref.current.width = tmp.width
      ref.current.height = tmp.height
      ref.current.getContext('2d')!.drawImage(tmp, 0, 0)
      tmp.width = 0
      onRatio(page.key, r)
      setState('ok')
    }).catch((e) => { if (!ac.signal.aborted) setState(e?.message || 'Page illisible.') })
    return () => ac.abort()
  }, [page.key, px, book, tries]) // eslint-disable-line
  const strokes = draft ? [...annot.strokes, draft] : annot.strokes
  return (
    <div className="sheetpage" style={{ width: w, height: w * ratio }}>
      {edges && <><i className="edge l" style={{ width: edges[0] }} /><i className="edge r" style={{ width: edges[1] }} /></>}
      <canvas ref={ref} />
      <svg viewBox={`0 0 1000 ${1000 * ratio}`} preserveAspectRatio="none">
        {strokes.map((s, i) => <polyline key={i} points={s.pts.join(' ')} fill="none" stroke={s.color} strokeWidth={s.width} strokeOpacity={s.hl ? 0.22 : 1} strokeLinecap="round" strokeLinejoin="round" />)}
      </svg>
      {annot.notes.map((n) => (
        <button key={n.id} type="button" className="postit" style={{ left: `${Math.min(n.x / 10, 70)}%`, top: `${Math.min(n.y / ratio / 10, 88)}%`, background: n.color }} onClick={() => onNote(n)}>{n.text}</button>
      ))}
      {state === 'load' && <div className="wait"><span className="spin" /></div>}
      {state !== 'load' && state !== 'ok' && <div className="wait"><Icon n="cloudAlert" /><p>{state}</p><button type="button" className="link" onClick={() => { setState('load'); retry((x) => x + 1) }}>Réessayer</button></div>}
    </div>
  )
}
