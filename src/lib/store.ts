import { useSyncExternalStore } from 'react'
import { aesKey, open, openJson, random, seal, sealJson, type Bytes } from './crypto'
import { db, getMeta, setMeta, type DocRow } from './db'
import { getMk, getPk, isUnlocked, onLockChange } from './vault'
import { syncReminder } from './reminders'

export type State = 'arrive' | 'encours' | 'traite'
export type Space = 'public' | 'prive' | null

/** Visible sans code, même pour un dossier privé : rien ici ne révèle le contenu. */
export interface Head {
  num: string
  state: State
  space: Space
  createdAt: number
  arrivedAt: string // AAAA-MM-JJ
  treatedAt?: number
  deletedAt?: number
  remindAt?: number
  updatedAt: number
}
export interface FileRef {
  id: string
  kind: 'image' | 'pdf' | 'word' | 'text' // word : original conservé ; text : mots du dossier, pour la recherche
  name: string
  pages: number
}
export interface PostIt { id: string; x: number; y: number; text: string; color: string }
export interface Stroke { color: string; width: number; hl: boolean; pts: number[] }
export interface Annot { notes: PostIt[]; strokes: Stroke[] }
export interface Body {
  title: string
  sender: string
  category: string
  color: string
  note: string
  files: FileRef[]
  annots: Record<string, Annot>
  marks: { page: number; label: string }[]
  lastPage: number
  history: { at: number; what: string }[]
}
export interface Doc extends Head {
  id: string
  body: Body | null // null : dossier privé verrouillé
}

export const TRASH_DAYS = 30
export const STATE_LABEL: Record<State, string> = { arrive: 'Arrivé', encours: 'En cours', traite: 'Traité' }

let docs: Doc[] = []
const deks = new Map<string, Bytes>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((f) => f())
export const useDocs = () =>
  useSyncExternalStore((f) => (listeners.add(f), () => void listeners.delete(f)), () => docs)
export const getDoc = (id: string) => docs.find((d) => d.id === id)
export const allDocs = () => docs

let onDirty = () => {}
export const setOnDirty = (f: () => void) => void (onDirty = f)

const HEAD_KEYS = ['num', 'state', 'space', 'createdAt', 'arrivedAt', 'treatedAt', 'deletedAt', 'remindAt', 'updatedAt'] as const
const headOf = (d: Doc) => Object.fromEntries(HEAD_KEYS.map((k) => [k, d[k]])) as unknown as Head

export async function decode(row: DocRow): Promise<Doc> {
  const head = await openJson<Head>(getMk(), row.head)
  const kek = head.space === 'prive' ? getPk() : getMk()
  if (!kek) {
    deks.delete(row.id)
    dropCache(row.id)
    return { ...head, id: row.id, body: null }
  }
  const dek = await open(kek, row.dek)
  const body = await openJson<Body>(await aesKey(dek), row.body)
  if (head.space === 'prive' && !isUnlocked()) return { ...head, id: row.id, body: null }
  deks.set(row.id, dek)
  return { ...head, id: row.id, body }
}

// Augmente à chaque changement en mémoire (modification, verrouillage) : un chargement en cours devenu
// périmé recommence au lieu d'écraser une modification ou de ramener un titre privé après verrouillage.
let epoch = 0

export async function load() {
  for (;;) {
    const writes = queue
    await writes
    if (writes !== queue) continue // une écriture vient de s'ajouter : on l'attend aussi
    const start = epoch
    const rows = await db.docs.filter((r) => !r.gone).toArray()
    const next = await Promise.all(rows.map(decode))
    if (start !== epoch || writes !== queue) continue
    docs = next.sort((a, b) => b.createdAt - a.createdAt)
    return emit()
  }
}

/** À appeler une fois les clés prêtes. */
export async function start() {
  await load()
  // Fichiers d'un ajout interrompu (app fermée avant l'enregistrement du dossier).
  const known = new Set(await db.docs.toCollection().primaryKeys())
  await db.files.filter((f) => !known.has(f.docId)).delete()
  await purgeExpired()
  for (const d of docs) if (d.remindAt && d.remindAt > Date.now()) void syncReminder(d)
}
onLockChange(() => {
  epoch++
  if (isUnlocked()) return void load()
  // Verrouillage : on efface immédiatement tout contenu privé de la mémoire.
  docs = docs.map((d) => {
    if (d.space !== 'prive') return d
    deks.delete(d.id)
    dropCache(d.id)
    return { ...d, body: null }
  })
  emit()
})

// ── Écritures : la mémoire change tout de suite, le disque suit dans l'ordre ──
let queue: Promise<unknown> = Promise.resolve()
export const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
  const p = queue.then(job)
  queue = p.catch((e) => console.error('écriture', e))
  return p
}
export const settled = () => queue

async function persist(d: Doc, dek: Bytes, kek: CryptoKey) {
  const [head, wrapped, body] = await Promise.all([
    sealJson(getMk(), headOf(d)),
    seal(kek, dek),
    sealJson(await aesKey(dek), d.body),
  ])
  await db.transaction('rw', db.docs, async () => {
    const rev = (await db.docs.get(d.id))?.rev ?? 0
    await db.docs.put({ id: d.id, head, dek: wrapped, body, rev, dirty: 1, gone: 0 })
  })
  onDirty()
}

export function update(id: string, what: string | null, fn: (d: Doc & { body: Body }) => void): Promise<void> {
  const cur = getDoc(id)
  const dek = deks.get(id)
  if (!cur?.body || !dek) return Promise.reject(new Error('Dossier verrouillé.'))
  const next = structuredClone(cur) as Doc & { body: Body }
  fn(next)
  next.updatedAt = Date.now()
  if (what) next.body.history.push({ at: next.updatedAt, what })
  const kek = next.space === 'prive' ? getPk() : getMk()
  if (!kek) return Promise.reject(new Error('Déverrouillez d’abord les dossiers privés.'))
  epoch++
  docs = docs.map((d) => (d.id === id ? next : d))
  emit()
  const key = dek.slice()
  void syncReminder(next)
  return enqueue(() => persist(next, key, kek))
}

// ── Numérotation ───────────────────────────────────────────────────────────
export type Counters = Record<string, number>
export const formatNum = (year: number | string, n: number) => `WNX-${year}-${String(n).padStart(4, '0')}`
/** Le compteur n'est jamais décrémenté : un numéro supprimé n'est pas réattribué. */
async function nextNum(): Promise<string> {
  return db.transaction('rw', db.meta, async () => {
    const c = (await getMeta<Counters>('counters')) ?? {}
    const y = new Date().getFullYear()
    c[y] = (c[y] ?? 0) + 1
    await setMeta('counters', c)
    return formatNum(y, c[y])
  })
}
export async function mergeCounters(remote: Counters): Promise<Counters> {
  return db.transaction('rw', db.meta, async () => {
    const c = (await getMeta<Counters>('counters')) ?? {}
    for (const [y, n] of Object.entries(remote)) c[y] = Math.max(c[y] ?? 0, n)
    await setMeta('counters', c)
    return c
  })
}
/** Deux téléphones hors ligne ont pu prendre le même numéro : on renumérote le dossier pas encore sauvegardé. */
export async function renumber(id: string) {
  const old = getDoc(id)?.num
  const num = await nextNum()
  await update(id, `Renuméroté (${old} déjà pris)`, (d) => void (d.num = num))
}

// ── Actions ────────────────────────────────────────────────────────────────
export interface NewFile { kind: FileRef['kind']; name: string; pages: number; data: Bytes }
export interface Fiche { title: string; sender: string; arrivedAt: string; category: string; color: string; note: string }

async function sealFiles(docId: string, dek: Bytes, files: NewFile[]): Promise<FileRef[]> {
  const key = await aesKey(dek)
  const refs: FileRef[] = []
  for (const f of files) {
    const id = crypto.randomUUID()
    const data = await seal(key, f.data)
    await db.files.put({ id, docId, size: data.length, up: 0, data })
    refs.push({ id, kind: f.kind, name: f.name, pages: f.pages })
  }
  return refs
}

export async function createDoc(f: Fiche, files: NewFile[]): Promise<string> {
  const id = crypto.randomUUID()
  const dek = random(32)
  const refs = await sealFiles(id, dek, files)
  const now = Date.now()
  const { arrivedAt, ...rest } = f
  const doc: Doc = {
    id, num: await nextNum(), state: 'arrive', space: null, createdAt: now, updatedAt: now, arrivedAt,
    body: { ...rest, files: refs, annots: {}, marks: [], lastPage: 0, history: [{ at: now, what: 'Dossier enregistré' }] },
  }
  await enqueue(() => persist(doc, dek, getMk()))
  deks.set(id, dek)
  epoch++
  docs = [doc, ...docs.filter((d) => d.id !== id)]
  emit()
  return id
}
export async function addFiles(id: string, files: NewFile[]) {
  const dek = deks.get(id)
  if (!dek) throw new Error('Dossier verrouillé.')
  const refs = await sealFiles(id, dek, files)
  await update(id, 'Pages ajoutées', (d) => void d.body.files.push(...refs))
}

/** Range le texte extrait à côté des pages, chiffré comme elles. `sig` dit de quels fichiers il vient. */
export async function saveText(id: string, sig: string, data: Bytes) {
  const dek = deks.get(id)
  if (!dek) return
  const [ref] = await sealFiles(id, dek, [{ kind: 'text', name: sig, pages: 0, data }])
  await update(id, null, (d) => void (d.body.files = [...d.body.files.filter((f) => f.kind !== 'text'), ref]))
}

export const startWork = (id: string) => update(id, 'Traitement commencé', (d) => void (d.state = 'encours'))
export const markTreated = (id: string) =>
  update(id, 'Marqué comme traité', (d) => {
    d.state = 'traite'
    d.treatedAt = Date.now()
    d.remindAt = undefined
  })
export const reopen = (id: string) =>
  update(id, 'Rouvert', (d) => {
    d.state = 'encours'
    d.space = null
    d.treatedAt = undefined
  })
export function classify(id: string, space: 'public' | 'prive') {
  if (getDoc(id)?.state !== 'traite') return Promise.reject(new Error('Seul un dossier traité peut être classé.'))
  return update(id, `Classé dans ${space === 'public' ? 'Public' : 'Privé'}`, (d) => void (d.space = space))
}
export const trash = (id: string) =>
  update(id, 'Mis à la corbeille', (d) => {
    d.deletedAt = Date.now()
    d.remindAt = undefined
  })
export const restore = (id: string) => update(id, 'Restauré', (d) => void (d.deletedAt = undefined))

export async function destroy(id: string) {
  epoch++
  docs = docs.filter((d) => d.id !== id)
  deks.delete(id)
  dropCache(id)
  emit()
  await enqueue(async () => {
    const none = new Uint8Array(0)
    await db.transaction('rw', db.docs, db.files, async () => {
      const row = await db.docs.get(id)
      if (row) await db.docs.put({ ...row, head: none, dek: none, body: none, gone: 1, dirty: 1 })
      await db.files.where('docId').equals(id).delete()
    })
  })
  onDirty()
}
export async function purgeExpired(now = Date.now()) {
  for (const d of docs.filter((d) => d.deletedAt && now - d.deletedAt > TRASH_DAYS * 864e5)) await destroy(d.id)
}

// ── Lecture des fichiers, avec un petit cache en mémoire ───────────────────
/** Mots des documents ouverts à la recherche. Effacés de la mémoire en même temps que le reste au verrouillage. */
export interface PageText { key: string; raw: string; low: string }
export const words = new Map<string, { sig: string; pages: PageText[] }>()
const cache = new Map<string, { docId: string; bytes: Bytes }>()
const CACHE_MAX = 80 * 1024 * 1024
export function dropCache(docId: string) {
  words.delete(docId)
  for (const [k, v] of cache) if (v.docId === docId) cache.delete(k)
}
let fetchRemote: (fileId: string) => Promise<Bytes> = () => Promise.reject(new Error('Fichier pas encore récupéré. Connectez-vous à Internet.'))
export const setFetchRemote = (f: typeof fetchRemote) => void (fetchRemote = f)

export async function readFile(docId: string, fileId: string): Promise<Bytes> {
  const hit = cache.get(fileId)
  if (hit) return hit.bytes
  const dek = deks.get(docId)
  if (!dek) throw new Error('Dossier verrouillé.')
  const key = await aesKey(dek)
  const row = await db.files.get(fileId)
  const bytes = await open(key, row?.data ?? (await fetchRemote(fileId)))
  if (!deks.has(docId)) throw new Error('Dossier verrouillé.')
  cache.set(fileId, { docId, bytes })
  let total = [...cache.values()].reduce((s, v) => s + v.bytes.length, 0)
  for (const [k, v] of cache) {
    if (total <= CACHE_MAX || k === fileId) break
    cache.delete(k)
    total -= v.bytes.length
  }
  return bytes
}

// ── Recherche ──────────────────────────────────────────────────────────────
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const frDate = (iso: string) => iso.split('-').reverse().join('/')
export interface Query { text: string; state?: State; space?: 'public' | 'prive'; category?: string; color?: string; from?: string; to?: string; by?: 'arrived' | 'treated' }
export interface Hit { doc: Doc; page?: number; count?: number; before?: string; match?: string; after?: string }
const localDay = (t: number) => { const d = new Date(t); return new Date(t - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
/** Les mots séparés doivent tous être présents ; entre guillemets, l'expression doit être exacte. */
export const terms = (text: string) => [...fold(text.normalize('NFC')).matchAll(/["«“]\s*([^"»”]+?)\s*["»”]|([^\s"«»“”]+)/g)].map((m) => (m[1] ?? m[2]).replace(/\s+/g, ' '))
/** Verrouillé, un dossier privé n'est trouvé que par son numéro, sa date ou son état, jamais par son titre. */
export function search(list: Doc[], q: Query): Hit[] {
  const need = terms(q.text)
  return list.flatMap((d): Hit[] => {
    if (d.deletedAt) return []
    if (q.space && d.space !== q.space) return []
    if (q.color && d.body?.color !== q.color) return []
    if (q.state && d.state !== q.state) return []
    if (q.category && d.body?.category !== q.category) return []
    const day = q.by === 'treated' ? (d.treatedAt ? localDay(d.treatedAt) : '') : d.arrivedAt
    if ((q.from || q.to) && !day) return []
    if (q.from && day < q.from) return []
    if (q.to && day > q.to) return []
    const hay = fold([d.num, frDate(d.arrivedAt), d.arrivedAt, STATE_LABEL[d.state], d.body?.title, d.body?.sender, d.body?.category, d.body?.note,
      ...Object.values(d.body?.annots ?? {}).flatMap((a) => a.notes.map((n) => n.text))].join(' '))
    const inside = need.filter((w) => !hay.includes(w))
    const pages = d.body ? (words.get(d.id)?.pages ?? []) : []
    if (!inside.every((w) => pages.some((p) => p.low.includes(w)))) return []
    // Montre la page qui réunit le plus de mots cherchés.
    const looked = inside.length ? inside : need
    let best = -1, score = 0, count = 0
    pages.forEach((p, i) => {
      const n = looked.filter((w) => p.low.includes(w)).length
      if (n) count++
      if (n > score) { score = n; best = i }
    })
    if (best < 0) return [{ doc: d }]
    const p = pages[best]
    const w = looked.find((x) => p.low.includes(x))!
    const at = p.low.indexOf(w)
    const start = Math.max(0, p.raw.lastIndexOf(' ', Math.max(0, at - 40)) + 1)
    return [{ doc: d, page: best, count, before: (start ? '…' : '') + p.raw.slice(start, at), match: p.raw.slice(at, at + w.length), after: p.raw.slice(at + w.length, at + w.length + 70) + '…' }]
  })
}
