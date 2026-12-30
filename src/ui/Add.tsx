import { useEffect, useMemo, useRef, useState } from 'react'
import { isNative, nativeScan } from '../lib/native'
import { importFile, importImage, prepareText, straighten, type Quad } from '../lib/pages'
import { addFiles, allDocs, createDoc, getDoc, update, useDocs, type Fiche, type NewFile } from '../lib/store'
import { attempt, Btn, COLORS, Icon, IconBtn, isoToday, nav, toast, Top, useBack } from './kit'

const CATS = ['Courrier', 'Facture', 'Contrat', 'Administratif', 'Juridique', 'Personnel']
interface Item { id: number; f: NewFile; url?: string; extra: NewFile[] }
let n = 0

export function AddScreen({ id, start }: { id?: string; start: 'scan' | 'import' }) {
  const [items, setItems] = useState<Item[]>([])
  const [busy, setBusy] = useState(false)
  const [crop, setCrop] = useState<number | null>(null)
  const [fiche, setFiche] = useState(false)
  const cam = useRef<HTMLInputElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  const urls = useRef<string[]>([])
  const url = (f: NewFile) => {
    if (f.kind !== 'image') return
    const u = URL.createObjectURL(new Blob([f.data], { type: 'image/jpeg' }))
    urls.current.push(u)
    return u
  }
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), [])
  const add = (fs: NewFile[]) => setItems((l) => [...l, { id: ++n, f: fs[0], url: url(fs[0]), extra: fs.slice(1) }])
  const work = async (job: () => Promise<void>) => { setBusy(true); await attempt(job); setBusy(false) }

  const scan = () => work(async () => {
    const pages = await nativeScan()
    if (!pages) return void cam.current?.click()
    for (const p of pages) add([await importImage(p, 'Page scannée')])
  })
  const files = (list: FileList | null, camera: boolean) => work(async () => {
    const errors: string[] = []
    for (const f of [...(list ?? [])]) {
      try {
        const got = camera ? [await importImage(f, 'Page photographiée')] : await importFile(f)
        add(got)
        if (camera) setCrop(n)
      } catch (e: any) { errors.push(e.message) }
    }
    if (errors.length) throw new Error(errors.join(' '))
  })
  const began = useRef(false)
  useEffect(() => {
    if (began.current) return
    began.current = true
    if (start === 'scan') void scan()
    else pick.current?.click()
  }, []) // eslint-disable-line
  const move = (i: number, d: number) => setItems((l) => { const a = [...l]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x); return a })
  const all = () => items.flatMap((i) => [i.f, ...i.extra])
  const next = () => {
    if (!id) return setFiche(true)
    void work(async () => { await addFiles(id, all()); toast('Pages ajoutées.'); nav.back() })
  }
  const inputs = (
    <>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void files(e.target.files, true); e.target.value = '' }} />
      <input ref={pick} type="file" multiple hidden accept="image/*,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword" onChange={(e) => { void files(e.target.files, false); e.target.value = '' }} />
    </>
  )
  const editing = items.find((i) => i.id === crop)
  if (editing) return <>{inputs}<Crop item={editing} onClose={() => setCrop(null)} onDone={(data) => { const f = { ...editing.f, data }; setItems((l) => l.map((x) => (x.id === editing.id ? { ...x, f, url: url(f) } : x))); setCrop(null) }} /></>
  if (fiche) return <FicheForm title="Nouveau dossier" onBack={() => setFiche(false)} submit="Enregistrer le dossier"
    initial={{ title: '', sender: '', arrivedAt: isoToday(), category: '', color: COLORS[0][0], note: '' }}
    onSave={async (f) => { const d = await createDoc(f, all()); toast(`${getDoc(d)!.num} enregistré.`); void prepareText(d).catch((e) => console.error('texte', e)); nav.replace({ n: 'doc', id: d }) }} />
  const total = items.reduce((s, i) => s + i.f.pages, 0)
  return (
    <>
      <Top title={id ? 'Ajouter des pages' : 'Nouveau dossier'} onBack={nav.back} />
      {inputs}
      <div className="main">
        <div className="two">
          {isNative && <Btn n="scan" onClick={() => void scan()} disabled={busy}>Scanner</Btn>}
          <Btn n="camera" onClick={() => cam.current?.click()} disabled={busy}>Photo</Btn>
          <Btn n="import" onClick={() => pick.current?.click()} disabled={busy}>Importer</Btn>
        </div>
        <p className="soft">Photos, PDF ou Word (.docx).{items.some((i) => i.f.kind === 'image') && ' Touchez une photo pour la recadrer.'}</p>
        {busy && <p className="busy"><span className="spin" />Préparation des pages…</p>}
        <div className="thumbs">
          {items.map((it, i) => (
            <div key={it.id} className="thumb">
              {it.url ? <button type="button" className="pic" aria-label={`Recadrer la page ${i + 1}`} onClick={() => setCrop(it.id)}><img src={it.url} alt="" /></button>
                : <div className="pic file"><Icon n="book" size={28} /><span>{it.f.name}</span><small>{it.f.pages} page{it.f.pages > 1 ? 's' : ''}</small></div>}
              <div className="two">
                <IconBtn n="back" label="Avancer" disabled={i === 0} onClick={() => move(i, -1)} />
                <IconBtn n="bin" label="Retirer" onClick={() => setItems((l) => l.filter((x) => x !== it))} />
                <IconBtn n="next" label="Reculer" disabled={i === items.length - 1} onClick={() => move(i, 1)} />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="foot"><Btn kind="p" disabled={!items.length || busy} onClick={next}>{id ? 'Ajouter au dossier' : 'Continuer'}{total ? ` · ${total} page${total > 1 ? 's' : ''}` : ''}</Btn></div>
    </>
  )
}

function Crop({ item, onDone, onClose }: { item: Item; onDone: (d: NewFile['data']) => void; onClose: () => void }) {
  useBack(onClose)
  const [q, setQ] = useState<Quad>([[0.04, 0.04], [0.96, 0.04], [0.96, 0.96], [0.04, 0.96]])
  const [turns, setTurns] = useState(0)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const drag = (i: number) => (e: React.PointerEvent) => {
    if (e.type === 'pointerdown') return (e.target as HTMLElement).setPointerCapture(e.pointerId)
    if (!(e.target as HTMLElement).hasPointerCapture(e.pointerId)) return
    const r = box.current!.getBoundingClientRect()
    const cl = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
    // Chaque coin reste dans son quart : le cadre ne peut pas se croiser.
    const left = i === 0 || i === 3, top = i < 2
    const x = cl((e.clientX - r.x) / r.width, left ? 0 : 0.52, left ? 0.48 : 1)
    const y = cl((e.clientY - r.y) / r.height, top ? 0 : 0.52, top ? 0.48 : 1)
    setQ((o) => o.map((p, j) => (j === i ? [x, y] : p)))
  }
  const ok = async () => { setBusy(true); await attempt(async () => onDone(await straighten(item.f.data, q, turns))); setBusy(false) }
  return (
    <>
      <Top title="Recadrer" onBack={onClose}><IconBtn n="rotate" label="Tourner d’un quart de tour" onClick={() => setTurns((t) => (t + 1) % 4)} /></Top>
      <div className="cropper"><div className="cropbox" ref={box}>
        <img src={item.url} alt="Page à recadrer" />
        <svg viewBox="0 0 1 1" preserveAspectRatio="none"><path fillRule="evenodd" d={`M0 0H1V1H0ZM${q.map((p) => p.join(' ')).join('L')}Z`} /><polygon points={q.join(' ')} /></svg>
        {q.map((p, i) => <button key={i} type="button" aria-label={`Coin ${i + 1}`} style={{ left: `${p[0] * 100}%`, top: `${p[1] * 100}%` }} onPointerDown={drag(i)} onPointerMove={drag(i)} />)}
      </div></div>
      <p className="soft center">Placez les quatre coins sur la feuille.{turns > 0 && ` Rotation de ${turns * 90}° à la validation.`}</p>
      <div className="foot two"><Btn onClick={onClose}>Garder la photo</Btn><Btn kind="p" disabled={busy} onClick={() => void ok()}>{busy ? 'Un instant…' : 'Recadrer'}</Btn></div>
    </>
  )
}

export function FicheForm({ title, initial, submit, onSave, onBack }: { title: string; initial: Fiche; submit: string; onSave: (f: Fiche) => Promise<void>; onBack: () => void }) {
  useBack(onBack)
  const [f, set] = useState(initial)
  const [busy, setBusy] = useState(false)
  const up = (p: Partial<Fiche>) => set((o) => ({ ...o, ...p }))
  const cats = useMemo(() => [...new Set([...CATS, ...allDocs().map((d) => d.body?.category ?? '')])].filter(Boolean), [])
  return (
    <form className="col" onSubmit={async (e) => {
      e.preventDefault()
      if (!f.title.trim()) return toast('Donnez un titre au dossier.')
      setBusy(true)
      await attempt(onSave({ ...f, title: f.title.trim(), sender: f.sender.trim(), category: f.category.trim() || 'Sans catégorie' }))
      setBusy(false)
    }}>
      <Top title={title} onBack={onBack} />
      <div className="main">
        <label>Titre<input value={f.title} maxLength={200} onChange={(e) => up({ title: e.target.value })} /></label>
        <label>Expéditeur<input value={f.sender} maxLength={200} onChange={(e) => up({ sender: e.target.value })} /></label>
        <label>Date d’arrivée<input type="date" required value={f.arrivedAt} onChange={(e) => up({ arrivedAt: e.target.value })} /></label>
        <label>Catégorie<input value={f.category} maxLength={60} onChange={(e) => up({ category: e.target.value })} /></label>
        <div className="chips">{cats.map((c) => <button key={c} type="button" aria-pressed={f.category === c} onClick={() => up({ category: c })}>{c}</button>)}</div>
        <fieldset><legend>Couleur</legend><div className="swatches">{COLORS.map(([c, name]) => <button key={c} type="button" aria-label={name} title={name} aria-pressed={f.color === c} style={{ background: c }} onClick={() => up({ color: c })}>{f.color === c && <Icon n="ok" />}</button>)}</div></fieldset>
        <label>Note<textarea rows={3} maxLength={4000} value={f.note} onChange={(e) => up({ note: e.target.value })} /></label>
      </div>
      <div className="foot"><Btn type="submit" kind="p" disabled={busy}>{busy ? 'Enregistrement…' : submit}</Btn></div>
    </form>
  )
}
export function EditScreen({ id }: { id: string }) {
  const d = useDocs().find((x) => x.id === id)
  if (!d?.body) return <Top title="Dossier verrouillé" onBack={nav.back} />
  const { title, sender, category, color, note } = d.body
  return <FicheForm title="Modifier la fiche" submit="Enregistrer" onBack={nav.back} initial={{ title, sender, category, color, note, arrivedAt: d.arrivedAt }}
    onSave={async ({ arrivedAt, ...b }) => { await update(id, 'Fiche modifiée', (x) => { x.arrivedAt = arrivedAt; Object.assign(x.body, b) }); nav.back() }} />
}
