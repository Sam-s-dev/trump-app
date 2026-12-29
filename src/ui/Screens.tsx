import { useEffect, useMemo, useState } from 'react'
import { bio, isNative } from '../lib/native'
import { countPages, prepareText } from '../lib/pages'
import { askReminderPermission } from '../lib/reminders'
import { classify, destroy, frDate, load, markTreated, reopen, restore, search, startWork, STATE_LABEL, trash, TRASH_DAYS, update, useDocs, type Doc, type State } from '../lib/store'
import { newRecoveryCode } from '../lib/crypto'
import { changePassword, login, syncNow, useSync, type SyncState } from '../lib/sync'
import { enableBio, getAccount, isUnlocked, lock, wipeDevice, type Account } from '../lib/vault'
import { getMeta, setMeta } from '../lib/db'
import { attempt, Btn, colorName, COLORS, Empty, fmtDay, fmtTime, Icon, IconBtn, nav, Sheet, toast, Top, type IconName } from './kit'
import { askPin, ChoosePin, Locked } from './Lock'

const alive = (d: Doc) => !d.deletedAt
const pl = (n: number) => `${n} page${n > 1 ? 's' : ''}`

/** `strict` : redemande le code même si l'espace privé est déjà ouvert. */
async function unlocked(title: string, text?: string, strict = false) {
  if (!strict && isUnlocked()) return true
  if (!(await askPin(title, text, strict))) return false
  await load()
  return true
}

function Row({ d, extra }: { d: Doc; extra?: string }) {
  return (
    <button type="button" className="row" onClick={() => nav.push({ n: 'doc', id: d.id })}>
      <i style={{ background: d.body?.color ?? '#8d958f' }} />
      <span><strong>{d.body?.title ?? 'Dossier privé'}</strong><span className="sub">{d.num}{d.body ? ` · ${extra ?? pl(countPages(d.body))}` : ''}</span></span>
      {d.remindAt && d.remindAt > Date.now() && <Icon n="bell" size={18} />}
      <Icon n={d.body ? 'next' : 'lock'} size={20} />
    </button>
  )
}

export function Home() {
  const docs = useDocs().filter(alive)
  const [add, setAdd] = useState(false)
  const count = (f: (d: Doc) => boolean) => docs.filter(f).length
  const tab = (n: IconName, label: string, c: number, color: string, go: () => void) => (
    <button key={label} type="button" style={{ ['--c' as any]: color }} onClick={go}><div><Icon n={n} /><span className="nb">{c}</span></div>{label}</button>
  )
  const due = docs.filter((d) => d.remindAt && d.remindAt <= Date.now())
  const recent = docs.filter((d) => d.space !== 'prive').slice(0, 5)
  return (
    <>
      <Top title="WARNOX"><SyncDot /><IconBtn n="gear" label="Paramètres" onClick={() => nav.push({ n: 'settings' })} /></Top>
      <div className="main withfab">
        <h1>Vos dossiers</h1>
        <div className="fol">
          {tab('inbox', 'Arrivés', count((d) => d.state === 'arrive'), '#21392f', () => nav.push({ n: 'list', kind: 'arrive' }))}
          {tab('work', 'En cours', count((d) => d.state === 'encours'), '#4b5f56', () => nav.push({ n: 'list', kind: 'encours' }))}
          {tab('stamp', 'Traités, à classer', count((d) => d.state === 'traite' && !d.space), '#6f7d76', () => nav.push({ n: 'list', kind: 'traite' }))}
          {tab('lib', 'Publics', count((d) => d.space === 'public'), '#39444a', () => nav.tab({ n: 'public' }))}
        </div>
        <button type="button" className="row" onClick={() => nav.tab({ n: 'prive' })}><Icon n="lock" /><span>Privés</span><span className="nb">{count((d) => d.space === 'prive')}</span></button>
        {due.length > 0 && <><h3>À reprendre aujourd’hui</h3>{due.map((d) => <Row key={d.id} d={d} extra={`rappel du ${fmtTime(d.remindAt!)}`} />)}</>}
        <h3>Derniers dossiers</h3>
        {recent.length ? recent.map((d) => <Row key={d.id} d={d} />) : <Empty n="inbox">Aucun dossier pour l’instant. Touchez + pour scanner ou importer le premier.</Empty>}
      </div>
      <button type="button" className="fab" aria-label="Ajouter un dossier" onClick={() => setAdd(true)}><Icon n="add" size={26} /></button>
      {add && <Sheet title="Nouveau dossier" onClose={() => setAdd(false)}>
        <Btn n="scan" onClick={() => { setAdd(false); nav.push({ n: 'add', start: 'scan' }) }}>Scanner un document</Btn>
        <Btn n="import" onClick={() => { setAdd(false); nav.push({ n: 'add', start: 'import' }) }}>Importer photo, PDF ou Word</Btn>
      </Sheet>}
    </>
  )
}

export function Lists({ kind }: { kind: State }) {
  const docs = useDocs().filter((d) => alive(d) && d.state === kind && (kind !== 'traite' || !d.space))
  const t = { arrive: 'Dossiers arrivés', encours: 'Dossiers en cours', traite: 'Traités, à classer' }[kind]
  const empty = { arrive: 'Aucun dossier en attente de lecture.', encours: 'Aucun dossier en cours de traitement.', traite: 'Tous les dossiers traités sont classés.' }[kind]
  return <><Top title={t} onBack={nav.back} /><div className="main">{docs.length ? docs.map((d) => <Row key={d.id} d={d} extra={d.body?.sender || undefined} />) : <Empty n={kind === 'arrive' ? 'inbox' : kind === 'encours' ? 'work' : 'stamp'}>{empty}</Empty>}</div></>
}

const GROUPS = { category: 'Catégorie', year: 'Année', color: 'Couleur' } as const
export function Space({ space }: { space: 'public' | 'prive' }) {
  const docs = useDocs().filter((d) => alive(d) && d.space === space)
  const [by, setBy] = useState<keyof typeof GROUPS>('category')
  const shut = space === 'prive' && !isUnlocked()
  const groups = useMemo(() => {
    const m = new Map<string, Doc[]>()
    for (const d of docs) {
      const k = by === 'year' ? d.arrivedAt.slice(0, 4) : by === 'color' ? colorName(d.body?.color ?? '') : (d.body?.category ?? '')
      m.set(k, [...(m.get(k) ?? []), d])
    }
    return [...m].sort(([a], [b]) => (by === 'year' ? b.localeCompare(a) : a.localeCompare(b, 'fr')))
  }, [docs, by])
  if (shut) return <Locked />
  return (
    <div className="col opened">
      <Top title={space === 'public' ? 'Dossiers publics' : 'Dossiers privés'}>{space === 'prive' && <IconBtn n="lock" label="Verrouiller" onClick={lock} />}</Top>
      <div className="main">
        <div className="seg" role="group" aria-label="Classer par">{(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((k) => <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)}>{GROUPS[k]}</button>)}</div>
        {groups.length ? groups.map(([g, l]) => <section key={g}><h3>{g}<span className="soft"> {l.length}</span></h3>{l.map((d) => <Row key={d.id} d={d} />)}</section>)
          : <Empty n={space === 'public' ? 'lib' : 'lock'}>{space === 'public' ? 'Aucun dossier public. Ces dossiers s’ouvrent sans code, sur ce téléphone seulement.' : 'Aucun dossier privé. Classez-y un dossier traité pour le protéger par votre code.'}</Empty>}
      </div>
    </div>
  )
}

export function DocScreen({ id }: { id: string }) {
  const d = useDocs().find((x) => x.id === id)
  const [ask, setAsk] = useState<'classify' | 'bin' | 'remind' | 'purge' | null>(null)
  const [stamping, setStamping] = useState(false)
  if (!d) return <Top title="Dossier supprimé" onBack={nav.back} />
  if (!d.body) return <><Top title={d.num} onBack={nav.back} /><Locked /></>
  const b = d.body
  const treat = async () => {
    setStamping(true)
    if (await attempt(markTreated(id))) setTimeout(() => { setStamping(false); setAsk('classify') }, 1150)
    else setStamping(false)
  }
  const place = async (s: 'public' | 'prive') => {
    setAsk(null)
    if (s === 'prive' && !(await unlocked('Ranger dans Privé', 'Entrez votre code pour fermer ce dossier.'))) return
    if (s === 'public' && d.space === 'prive' && !(await unlocked('Rendre public', 'Ce dossier pourra s’ouvrir sans code.', true))) return
    if (await attempt(classify(id, s))) toast(s === 'public' ? 'Rangé dans Publics.' : 'Rangé dans Privés.')
  }
  const again = async () => {
    if (d.space === 'prive' && !(await unlocked('Rouvrir le dossier', 'Il quittera l’espace privé et pourra s’ouvrir sans code.', true))) return
    await attempt(reopen(id))
  }
  const read = () => nav.push({ n: 'book', id })
  const editable = !d.deletedAt
  return (
    <>
      <Top title={d.num} onBack={nav.back}>
        {editable && <><IconBtn n="bell" label="Rappel" on={!!d.remindAt} onClick={() => setAsk('remind')} /><IconBtn n="edit" label="Modifier la fiche" onClick={() => nav.push({ n: 'edit', id })} /><IconBtn n="bin" label="Mettre à la corbeille" onClick={() => setAsk('bin')} /></>}
      </Top>
      <div className="main">
        <button type="button" className="cover" style={{ ['--c' as any]: b.color }} onClick={read} aria-label={`Lire ${b.title}`}>
          <strong>{b.title}</strong><span>{pl(countPages(b))}{b.lastPage > 0 && ` · reprise page ${b.lastPage + 1}`}</span>
          {d.state === 'traite' && <span className={'st' + (stamping ? ' slam' : '')}>TRAITÉ<small>{fmtDay(d.treatedAt ?? d.updatedAt)}</small></span>}
        </button>
        <Btn n="book" onClick={read}>Lire</Btn>
        {d.deletedAt ? <>
          <Btn kind="p" n="undo" onClick={() => void attempt(restore(id)).then((ok) => ok && toast('Dossier restauré.'))}>Restaurer</Btn>
          <Btn kind="danger" onClick={() => setAsk('purge')}>Supprimer définitivement</Btn>
        </> : <>
          {d.state === 'arrive' && <Btn n="work" onClick={() => void attempt(startWork(id))}>Commencer le traitement</Btn>}
          {d.state !== 'traite' && <Btn kind="p" n="stamp" onClick={() => void treat()}>Marquer comme traité</Btn>}
          {d.state === 'traite' && !d.space && <Btn kind="p" n="lib" disabled={stamping} onClick={() => setAsk('classify')}>Classer ce dossier</Btn>}
          {d.space === 'public' && <Btn n="lock" onClick={() => void place('prive')}>Déplacer vers Privé</Btn>}
          {d.space === 'prive' && <Btn n="lib" onClick={() => void place('public')}>Déplacer vers Public</Btn>}
          {d.state === 'traite' && <Btn kind="quiet" disabled={stamping} onClick={() => void again()}>Rouvrir le dossier</Btn>}
          {d.state !== 'traite' && <Btn kind="quiet" n="add" onClick={() => nav.push({ n: 'add', id, start: 'import' })}>Ajouter des pages</Btn>}
        </>}
        <h3>Fiche</h3>
        <dl>
          {([['Expéditeur', b.sender || 'Non indiqué'], ['Arrivé le', frDate(d.arrivedAt)], ['Catégorie', b.category], ['État', STATE_LABEL[d.state] + (d.space ? `, ${d.space === 'public' ? 'public' : 'privé'}` : '')], ...(d.remindAt ? [['Rappel', fmtTime(d.remindAt)]] : [])] as [string, string][]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        {b.note && <><h3>Note</h3><p className="pre">{b.note}</p></>}
        <h3>Historique</h3>
        <ol className="hist">{[...b.history].reverse().map((h, i) => <li key={i}><span>{h.what}</span><time>{fmtTime(h.at)}</time></li>)}</ol>
      </div>
      {ask === 'classify' && <Sheet title="Où ranger ce dossier ?" onClose={() => setAsk(null)}>
        <Btn n="lib" onClick={() => void place('public')}>Public</Btn><p className="soft">S’ouvre sans code, sur ce téléphone seulement.</p>
        <Btn n="lock" onClick={() => void place('prive')}>Privé</Btn><p className="soft">S’ouvre avec votre code{isNative ? ' ou votre empreinte' : ''}.</p>
        <Btn kind="quiet" onClick={() => setAsk(null)}>Plus tard</Btn>
      </Sheet>}
      {ask === 'bin' && <Sheet title="Mettre à la corbeille ?" onClose={() => setAsk(null)}><p>Vous pourrez restaurer ce dossier pendant {TRASH_DAYS} jours.</p>
        <Btn kind="danger" n="bin" onClick={() => void attempt(trash(id)).then((ok) => { if (ok) { toast('Dossier mis à la corbeille.'); nav.back() } })}>Mettre à la corbeille</Btn><Btn kind="quiet" onClick={() => setAsk(null)}>Annuler</Btn></Sheet>}
      {ask === 'purge' && <Sheet title="Supprimer définitivement ?" onClose={() => setAsk(null)}><p>« {b.title} » et ses {pl(countPages(b))} seront effacés partout. Personne ne pourra les récupérer.</p>
        <Btn kind="danger" onClick={() => void attempt(destroy(id)).then(() => nav.back())}>Supprimer définitivement</Btn><Btn kind="quiet" onClick={() => setAsk(null)}>Annuler</Btn></Sheet>}
      {ask === 'remind' && <Remind d={d} onClose={() => setAsk(null)} />}
    </>
  )
}
function Remind({ d, onClose }: { d: Doc; onClose: () => void }) {
  const loc = (t: number) => { const x = new Date(t); return new Date(t - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
  const tomorrow = () => { const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(9, 0, 0, 0); return t.getTime() }
  const [v, set] = useState(loc(d.remindAt ?? tomorrow()))
  const save = async () => {
    const t = new Date(v).getTime()
    if (!(t > Date.now())) return toast('Choisissez une date à venir.')
    if (!(await askReminderPermission())) return toast('Autorisez les notifications de WARNOX dans les réglages du téléphone.')
    if (await attempt(update(d.id, 'Rappel programmé', (x) => void (x.remindAt = t)))) onClose()
  }
  return (
    <Sheet title="Rappel" onClose={onClose}>
      <label>Date et heure<input type="datetime-local" value={v} onChange={(e) => set(e.target.value)} /></label>
      {!isNative && <p className="soft">Le dossier apparaîtra en haut de l’accueil à cette date.</p>}
      <Btn kind="p" n="bell" onClick={() => void save()}>Programmer le rappel</Btn>
      {d.remindAt && <Btn kind="quiet" onClick={() => void attempt(update(d.id, 'Rappel retiré', (x) => void (x.remindAt = undefined))).then(onClose)}>Retirer le rappel</Btn>}
    </Sheet>
  )
}

const day = (back = 0) => { const d = new Date(); d.setDate(d.getDate() - back); return isoOf(d) }
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const PERIODS: [string, () => [string, string]][] = [
  ['Aujourd’hui', () => [day(), day()]],
  ['7 derniers jours', () => [day(6), day()]],
  ['Ce mois-ci', () => [day().slice(0, 8) + '01', day()]],
  ['Mois dernier', () => { const d = new Date(); return [isoOf(new Date(d.getFullYear(), d.getMonth() - 1, 1)), isoOf(new Date(d.getFullYear(), d.getMonth(), 0))] }],
  ['Cette année', () => [day().slice(0, 4) + '-01-01', day()]],
]
const NONE = { text: '', state: '' as State | '', space: '' as '' | 'public' | 'prive', category: '', color: '', from: '', to: '', by: 'arrived' as 'arrived' | 'treated' }

export function Search() {
  const docs = useDocs()
  const [q, set] = useState(NONE)
  const [more, setMore] = useState(false)
  const [ready, setReady] = useState(0)
  const [reading, setReading] = useState(false)
  const up = (p: Partial<typeof NONE>) => set((o) => ({ ...o, ...p }))
  const typed = q.text.trim().length > 1
  // Le texte des documents est préparé dès la première frappe, puis reste prêt.
  const wanted = docs.filter((d) => d.body && !d.deletedAt).map((d) => d.id).join()
  useEffect(() => {
    if (!typed) return
    let on = true
    setReading(true)
    void (async () => {
      for (const id of wanted.split(',').filter(Boolean)) {
        if (!on) return
        await prepareText(id).catch((e) => console.error('texte', e))
        if (on) setReady((n) => n + 1)
      }
      if (on) setReading(false)
    })()
    return () => { on = false }
  }, [typed, wanted])
  const cats = [...new Set(docs.map((d) => d.body?.category).filter(Boolean))].sort() as string[]
  const { text: _, by: __, ...filters } = q
  const active = Object.values(filters).filter(Boolean).length
  const used = q.text.trim() || active
  const res = useMemo(() => (used ? search(docs, { text: q.text, state: q.state || undefined, space: q.space || undefined, category: q.category || undefined, color: q.color || undefined, from: q.from || undefined, to: q.to || undefined, by: q.by }) : []), [docs, q, used, ready])
  const period = PERIODS.find(([, f]) => { const [a, b] = f(); return q.from === a && q.to === b })?.[0]
  return (
    <>
      <Top title="Recherche">{!!used && <button type="button" className="link" onClick={() => { set(NONE); setMore(false) }}>Effacer</button>}</Top>
      <div className="main">
        <div className="find"><Icon n="search" /><input type="search" aria-label="Rechercher" placeholder="Mots, titre, numéro, expéditeur" enterKeyHint="search" value={q.text} onChange={(e) => up({ text: e.target.value })} /></div>
        <div className="chips scrollx" role="group" aria-label="Période">{PERIODS.map(([n, f]) => <button key={n} type="button" aria-pressed={period === n} onClick={() => { const [a, b] = f(); up(period === n ? { from: '', to: '' } : { from: a, to: b }) }}>{n}</button>)}</div>
        <button type="button" className="row filters" aria-expanded={more} onClick={() => setMore(!more)}><span>Plus de critères{active > 0 && ` (${active} actif${active > 1 ? 's' : ''})`}</span><Icon n={more ? 'close' : 'add'} size={20} /></button>
        {more && <div className="grow">
          <div className="two"><label>Du<input type="date" value={q.from} max={q.to || undefined} onChange={(e) => up({ from: e.target.value })} /></label><label>Au<input type="date" value={q.to} min={q.from || undefined} onChange={(e) => up({ to: e.target.value })} /></label></div>
          <label>Selon<select value={q.by} onChange={(e) => up({ by: e.target.value as 'arrived' })}><option value="arrived">la date d’arrivée</option><option value="treated">la date de traitement</option></select></label>
          <div className="two"><label>État<select value={q.state} onChange={(e) => up({ state: e.target.value as State })}><option value="">Tous</option>{(['arrive', 'encours', 'traite'] as State[]).map((x) => <option key={x} value={x}>{STATE_LABEL[x]}</option>)}</select></label>
            <label>Rangé dans<select value={q.space} onChange={(e) => up({ space: e.target.value as 'public' })}><option value="">Partout</option><option value="public">Publics</option><option value="prive">Privés</option></select></label></div>
          <div className="two"><label>Catégorie<select value={q.category} onChange={(e) => up({ category: e.target.value })}><option value="">Toutes</option>{cats.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label>Couleur<select value={q.color} onChange={(e) => up({ color: e.target.value })}><option value="">Toutes</option>{COLORS.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></label></div>
        </div>}
        {!!used && <p className="soft count" role="status">{res.length ? `${res.length} dossier${res.length > 1 ? 's' : ''}` : ''}{reading && typed ? `${res.length ? ' · ' : ''}Lecture des documents…` : ''}</p>}
        {res.map((h) => <div key={h.doc.id}><Row d={h.doc} />
          {h.page !== undefined && <button type="button" className="hit" onClick={() => nav.push({ n: 'book', id: h.doc.id, page: h.page })}><b>Page {h.page + 1}</b>{h.count! > 1 && ` et ${h.count! - 1} autre${h.count! > 2 ? 's' : ''}`}<span>{h.before}<mark>{h.match}</mark>{h.after}</span></button>}</div>)}
        {!used && <Empty n="search">Cherchez un mot écrit dans un PDF ou un Word, un titre, un numéro ou un expéditeur. Mettez des guillemets pour une expression exacte.</Empty>}
        {!!used && !res.length && !reading && <Empty n="search">Aucun dossier ne correspond.</Empty>}
        {!!used && !isUnlocked() && docs.some((d) => d.space === 'prive' && !d.deletedAt) && <Btn kind="quiet" n="lock" onClick={() => void unlocked('Chercher dans Privés', 'Entrez votre code pour inclure les dossiers privés.')}>Chercher aussi dans les dossiers privés</Btn>}
      </div>
    </>
  )
}

export function Trash() {
  const docs = useDocs().filter((d) => d.deletedAt).sort((a, b) => b.deletedAt! - a.deletedAt!)
  const left = (d: Doc) => { const n = Math.max(1, TRASH_DAYS - Math.floor((Date.now() - d.deletedAt!) / 864e5)); return `encore ${n} jour${n > 1 ? 's' : ''}` }
  return <><Top title="Corbeille" onBack={nav.back} /><div className="main">{docs.length ? docs.map((d) => <Row key={d.id} d={d} extra={left(d)} />) : <Empty n="bin">La corbeille est vide.</Empty>}</div></>
}

const SYNC: Record<SyncState['phase'], [IconName, string]> = { idle: ['cloudOk', 'Tout est sauvegardé'], busy: ['cloudSync', 'Sauvegarde en cours…'], offline: ['cloudOff', 'Hors ligne'], auth: ['cloudAlert', 'Reconnexion nécessaire'], error: ['cloudAlert', 'Sauvegarde interrompue'], off: ['cloudOff', 'Sauvegarde en ligne pas encore activée'] }
function SyncDot() {
  const s = useSync()
  const [n, t] = SYNC[s.phase]
  return <button type="button" className={'ic sync ' + s.phase} aria-label={t} title={t} onClick={() => { toast(s.message ?? (s.pending ? `${t}. ${s.pending} élément${s.pending > 1 ? 's' : ''} en attente.` : t + '.')); void syncNow() }}><Icon n={n} /></button>
}

export function Settings({ onWiped }: { onWiped: () => void }) {
  const s = useSync()
  const [acc, setAcc] = useState<Account>()
  const [b, setB] = useState({ available: false, enrolled: false })
  const [mins, setMins] = useState(2)
  const [ask, setAsk] = useState<'pin' | 'pw' | 'rec' | 'out' | 'login' | null>(null)
  const refresh = () => void bio.status().then(setB).catch(() => {})
  useEffect(() => { void getAccount().then(setAcc); void getMeta<number>('autolock').then((m) => m && setMins(m)); refresh() }, [s.phase])
  const toggleBio = async () => {
    if (b.enrolled) await attempt(bio.clear())
    else if (await unlocked('Activer l’empreinte', undefined, true)) await attempt(enableBio())
    refresh()
  }
  const mo = (n: number) => (n < 1e9 ? `${Math.round(n / 1048576)} Mo` : `${(n / 1073741824).toFixed(1).replace('.', ',')} Go`)
  return (
    <>
      <Top title="Paramètres" onBack={nav.back} />
      <div className="main">
        <h3>Compte</h3>
        <dl><div><dt>Adresse</dt><dd>{acc?.email}</dd></div></dl>
        <button type="button" className="row" onClick={() => setAsk('pw')}><span>Changer mes identifiants</span><Icon n="next" size={20} /></button>
        <button type="button" className="row" onClick={() => setAsk('rec')}><span>Nouvelle clé de secours</span><Icon n="next" size={20} /></button>
        <h3>Sauvegarde</h3>
        <button type="button" className="row" onClick={() => (s.phase === 'auth' ? setAsk('login') : void syncNow())}><Icon n={SYNC[s.phase][0]} /><span><strong>{SYNC[s.phase][1]}</strong><span className="sub">{s.message ?? (s.pending ? `${s.pending} élément${s.pending > 1 ? 's' : ''} à envoyer` : s.missing ? `${s.missing} fichier${s.missing > 1 ? 's' : ''} à récupérer` : s.at ? `Dernière fois : ${fmtTime(s.at)}` : 'Vos dossiers sont sur ce téléphone.')}</span></span></button>
        {s.quota ? <div className="quota"><progress max={s.quota} value={s.used} aria-label="Espace utilisé" /><span className="sub">{mo(s.used!)} utilisés sur {mo(s.quota)}</span></div> : null}
        <h3>Sécurité</h3>
        <button type="button" className="row" onClick={async () => { if (await unlocked('Code actuel', undefined, true)) setAsk('pin') }}><span>Changer le code secret</span><Icon n="next" size={20} /></button>
        {isNative && <label className="row"><span><strong>Empreinte</strong><span className="sub">{b.available ? 'Ouvrir l’espace privé sans taper le code' : 'Aucune empreinte enregistrée sur ce téléphone'}</span></span><input type="checkbox" role="switch" checked={b.enrolled} disabled={!b.available} onChange={() => void toggleBio()} /></label>}
        <label className="row"><span>Verrouiller après</span><select value={mins} onChange={(e) => { const m = +e.target.value; setMins(m); void setMeta('autolock', m); dispatchEvent(new Event('autolock')) }}>{[1, 2, 5, 10].map((m) => <option key={m} value={m}>{m} min</option>)}</select></label>
        <h3>Dossiers</h3>
        <button type="button" className="row" onClick={() => nav.push({ n: 'trash' })}><Icon n="bin" /><span>Corbeille</span><Icon n="next" size={20} /></button>
        <Btn kind="danger" onClick={() => setAsk('out')}>Se déconnecter de ce téléphone</Btn>
        <p className="soft center">WARNOX 1.0</p>
      </div>
      {ask === 'pin' && <Sheet title="Nouveau code secret" onClose={() => setAsk(null)}><ChoosePin onDone={async () => { if (b.enrolled) await attempt(enableBio()); setAsk(null); toast('Code secret changé.') }} /></Sheet>}
      {ask === 'pw' && acc && <Password email={acc.email} onClose={() => { setAsk(null); void getAccount().then(setAcc) }} />}
      {ask === 'rec' && <NewRecovery onClose={() => setAsk(null)} />}
      {ask === 'login' && acc && <Relogin email={acc.email} onClose={() => setAsk(null)} />}
      {ask === 'out' && <Sheet title="Se déconnecter ?" onClose={() => setAsk(null)}>
        {acc?.pending || s.pending || s.phase !== 'idle' ? <p>Tout n’est pas encore sauvegardé en ligne : se déconnecter maintenant effacerait des dossiers pour toujours. Attendez « Tout est sauvegardé ».</p>
          : <><p>Les dossiers seront effacés de ce téléphone. Ils reviendront à la prochaine connexion.</p><Btn kind="danger" onClick={() => void attempt(wipeDevice()).then((ok) => { if (ok) { setAsk(null); onWiped() } })}>Se déconnecter</Btn></>}
        <Btn kind="quiet" onClick={() => setAsk(null)}>Annuler</Btn></Sheet>}
    </>
  )
}
function NewRecovery({ onClose }: { onClose: () => void }) {
  const [a, setA] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  if (code) return <Sheet title="Votre clé de secours" onClose={onClose}><p>Notez-la sur papier. L’ancienne clé ne marche plus.</p><p className="code">{code}</p><Btn kind="p" onClick={onClose}>Je l’ai notée</Btn></Sheet>
  return <Sheet title="Nouvelle clé de secours" onClose={onClose}><form onSubmit={async (e) => {
    e.preventDefault()
    setBusy(true)
    const was = isUnlocked()
    const c = newRecoveryCode()
    if (await attempt(changePassword(a, 'pw', a, undefined, c))) { setCode(c); if (!was) lock() }
    setBusy(false)
  }}>
    <p className="soft">Elle remplace le mot de passe en cas d’oubli. L’ancienne clé cessera de fonctionner.</p>
    <label>Mot de passe<input type="password" autoComplete="current-password" value={a} onChange={(e) => setA(e.target.value)} /></label>
    <Btn type="submit" kind="p" disabled={!a || busy}>{busy ? 'Un instant…' : 'Créer la clé'}</Btn></form></Sheet>
}
function Password({ email, onClose }: { email: string; onClose: () => void }) {
  const [mail, setMail] = useState(email)
  const [a, setA] = useState('')
  const [n, setN] = useState('')
  const [busy, setBusy] = useState(false)
  return <Sheet title="Changer mes identifiants" onClose={onClose}><form onSubmit={async (e) => {
    e.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(mail.trim())) return toast('Vérifiez l’adresse e-mail.')
    if (n && n.length < 10) return toast('Le mot de passe doit avoir au moins 10 caractères.')
    setBusy(true)
    const was = isUnlocked()
    if (await attempt(changePassword(a, 'pw', n || a, mail))) { toast('Identifiants changés.'); if (!was) lock(); onClose() }
    setBusy(false)
  }}>
    <label>Adresse e-mail<input type="email" autoCapitalize="none" value={mail} onChange={(e) => setMail(e.target.value)} /></label>
    <label>Mot de passe actuel<input type="password" autoComplete="current-password" value={a} onChange={(e) => setA(e.target.value)} /></label>
    <label>Nouveau mot de passe<input type="password" autoComplete="new-password" value={n} onChange={(e) => setN(e.target.value)} /><small>Au moins 10 caractères. Laissez vide pour garder l’actuel.</small></label>
    <Btn type="submit" kind="p" disabled={!a || (!n && mail === email) || busy}>{busy ? 'Un instant…' : 'Changer'}</Btn></form></Sheet>
}
function Relogin({ email, onClose }: { email: string; onClose: () => void }) {
  const [a, setA] = useState('')
  const [busy, setBusy] = useState(false)
  return <Sheet title="Reconnexion" onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); setBusy(true); const was = isUnlocked(); if (await attempt(login(email, a, 'pw'))) { if (!was) lock(); void syncNow(); onClose() } setBusy(false) }}>
    <label>Mot de passe de {email}<input type="password" autoComplete="current-password" value={a} onChange={(e) => setA(e.target.value)} /></label>
    <Btn type="submit" kind="p" disabled={!a || busy}>{busy ? 'Un instant…' : 'Se reconnecter'}</Btn></form></Sheet>
}
