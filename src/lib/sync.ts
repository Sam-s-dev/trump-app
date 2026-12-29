import { useSyncExternalStore } from 'react'
import { b64, fromPassword, fromRecovery, unb64, type Bytes } from './crypto'
import { db, getMeta, setMeta, type DocRow } from './db'
import { secure } from './native'
import { syncReminder } from './reminders'
import { allDocs, decode, enqueue, load, mergeCounters, renumber, setFetchRemote, setOnDirty, settled, type Counters } from './store'
import { getAccount, openAccount, rewrapFor, type Account } from './vault'

const target: string = import.meta.env.VITE_API_URL ?? ''
export const hasServer = target !== ''
/** « self » : l'API est à la même adresse que l'application (version installée depuis le navigateur). */
const API = target === 'self' ? '' : target.replace(/\/$/, '')

export class ApiError extends Error {
  constructor(public code: string, message: string) { super(message) }
}
async function call<T = any>(op: string, body: object = {}, token?: string | null): Promise<T> {
  if (!hasServer) throw new ApiError('OFFLINE', 'La sauvegarde en ligne n’est pas encore activée.')
  let res: Response
  try {
    res = await fetch(`${API}/api/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ op, ...body }),
      signal: AbortSignal.timeout(30_000),
    })
  } catch {
    throw new ApiError('OFFLINE', 'Pas de connexion Internet.')
  }
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(j.code ?? 'SERVER', j.message ?? 'Le serveur ne répond pas. Réessayez plus tard.')
  return j
}

// ── Compte ─────────────────────────────────────────────────────────────────
/** Nouveau téléphone : récupère le compte en ligne puis ouvre les clés. */
export async function login(email: string, secret: string, kind: 'pw' | 'rec') {
  email = email.trim().toLowerCase()
  const { salt } = await call('params', { email })
  const by = kind === 'pw' ? await fromPassword(secret, unb64(salt)) : await fromRecovery(secret)
  const r = await call('login', { email, kind, auth: by.auth })
  await openAccount({ email, salt, keys: r.keys }, by, kind)
  await secure.set('token', r.token)
}
/** `proof` : mot de passe actuel ou clé de secours. Change aussi l'adresse et la clé de secours si elles sont données. */
export async function changePassword(proof: string, kind: 'pw' | 'rec', next: string, email?: string, recovery?: string) {
  const acc = (await getAccount())!
  const by = kind === 'pw' ? await fromPassword(proof, unb64(acc.salt)) : await fromRecovery(proof)
  await openAccount(acc, by, kind)
  const r = await rewrapFor(next, email, recovery)
  if (!acc.pending) {
    await call('setPassword', { email: acc.email, kind, proof: by.auth, salt: r.next.salt, auth: r.auth, keys: r.next.keys, newEmail: r.next.email, recAuth: r.recAuth })
    // Enregistré avant la reconnexion : si le réseau coupe ici, le téléphone connaît déjà les nouveaux identifiants.
    await setMeta('account', r.next)
    const s = await call('login', { email: r.next.email, kind: 'pw', auth: r.auth })
    await secure.set('token', s.token)
  }
  await setMeta('account', r.next)
}

// ── État affiché ───────────────────────────────────────────────────────────
export interface SyncState { phase: 'idle' | 'busy' | 'offline' | 'auth' | 'error' | 'off'; pending: number; missing: number; message?: string; used?: number; quota?: number; at?: number }
let state: SyncState = { phase: hasServer ? 'idle' : 'off', pending: 0, missing: 0 }
const listeners = new Set<() => void>()
const set = (p: Partial<SyncState>) => {
  state = { ...state, ...p }
  listeners.forEach((f) => f())
}
export const useSync = () => useSyncExternalStore((f) => (listeners.add(f), () => void listeners.delete(f)), () => state)

async function count() {
  const [d, f, all] = await Promise.all([db.docs.where('dirty').equals(1).count(), db.files.where('up').equals(0).count(), db.files.filter((x) => !x.data).count()])
  set({ pending: d + f, missing: all })
}

// ── Synchronisation ────────────────────────────────────────────────────────
interface Wire { id: string; head: string; dek: string; body: string; rev: number; gone: boolean }
let running: Promise<void> | null = null
let again = false
let timer: ReturnType<typeof setTimeout> | undefined

export function schedule(ms = 1500) {
  clearTimeout(timer)
  timer = setTimeout(() => void syncNow(), ms)
}
export function syncNow(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = cycle().finally(() => {
    running = null
    if (again) {
      again = false
      schedule(300)
    }
  })
  return running
}

async function ensureToken(): Promise<string> {
  const acc = await getAccount()
  if (!acc) throw new ApiError('AUTH', 'Aucun compte.')
  if (acc.pending) {
    const r = await call('register', { email: acc.email, salt: acc.salt, keys: acc.keys, ...acc.pending })
    await secure.set('token', r.token)
    const { pending: _, ...rest } = acc
    await setMeta('account', rest satisfies Account)
    return r.token
  }
  const t = await secure.get('token')
  if (!t) throw new ApiError('AUTH', 'Reconnectez-vous pour reprendre la sauvegarde.')
  return t
}

async function cycle() {
  await count()
  if (!hasServer) return
  set({ phase: 'busy', message: undefined })
  try {
    const token = await ensureToken()
    await settled()
    await pull(token)
    await push(token)
    // Un envoi refusé (espace plein, fichier abîmé) ne doit pas empêcher de récupérer les autres.
    const failed = [...(await uploadFiles(token)), ...(await downloadFiles(token))]
    if (failed.length) throw failed[0]
    const u = await call('usage', {}, token)
    set({ phase: 'idle', at: Date.now(), used: u.used, quota: u.quota })
  } catch (e: any) {
    set({ phase: e.code === 'OFFLINE' ? 'offline' : e.code === 'AUTH' ? 'auth' : 'error', message: e.message })
  }
  await count()
}

async function pull(token: string) {
  let since = (await getMeta<number>('since')) ?? 0
  let changed = false
  for (;;) {
    const r = await call<{ docs: Wire[]; files: { id: string; docId: string; size: number }[]; counters: Counters; since: number; more: boolean }>('pull', { since }, token)
    await mergeCounters(r.counters)
    for (const w of r.docs) changed = (await enqueue(() => absorb(w))) || changed
    for (const f of r.files) if (!(await db.files.get(f.id))) await db.files.put({ ...f, up: 1, data: null })
    since = r.since
    await setMeta('since', since)
    if (!r.more) break
  }
  if (changed) {
    await load()
    for (const d of allDocs()) if (d.remindAt) void syncReminder(d)
  }
  await fixDuplicates()
}

async function absorb(w: Wire): Promise<boolean> {
  const local = await db.docs.get(w.id)
  if (local && local.rev >= w.rev) return false
  const row: DocRow = { id: w.id, head: unb64(w.head), dek: unb64(w.dek), body: unb64(w.body), rev: w.rev, dirty: 0, gone: w.gone ? 1 : 0 }
  if (local?.dirty && !w.gone) {
    // Modifié des deux côtés : la version la plus récente gagne.
    const mine = local.gone ? Infinity : (await decode(local)).updatedAt
    if (mine >= (await decode(row)).updatedAt) {
      await db.docs.update(w.id, { rev: w.rev })
      return false
    }
  }
  await db.docs.put(row)
  if (w.gone) await db.files.where('docId').equals(w.id).delete()
  return true
}

async function fixDuplicates() {
  const seen = new Map<string, string>()
  for (const d of allDocs()) {
    const other = seen.get(d.num)
    if (!other) {
      seen.set(d.num, d.id)
      continue
    }
    for (const id of [d.id, other]) {
      if ((await db.docs.get(id))?.rev === 0) {
        await renumber(id)
        break
      }
    }
  }
}

async function push(token: string) {
  const rows = await db.docs.where('dirty').equals(1).toArray()
  const counters = (await getMeta<Counters>('counters')) ?? {}
  for (const r of rows) {
    const res = await call<{ rev?: number; conflict?: boolean }>('push', {
      counters,
      doc: { id: r.id, head: b64(r.head), dek: b64(r.dek), body: b64(r.body), rev: r.rev, gone: !!r.gone } satisfies Wire,
    }, token)
    if (res.conflict) {
      again = true
      continue
    }
    await db.transaction('rw', db.docs, async () => {
      const now = await db.docs.get(r.id)
      if (!now) return
      // Une modification faite pendant l'envoi reste à envoyer (le contenu chiffré diffère alors toujours).
      const same = now.gone === r.gone && now.head.length === r.head.length && now.head.every((x, i) => x === r.head[i])
      await db.docs.update(r.id, { rev: res.rev!, dirty: same ? 0 : 1 })
      if (!same) again = true
    })
  }
}

const fatal = (e: any) => e.code === 'OFFLINE' || e.code === 'AUTH'

async function uploadFiles(token: string): Promise<unknown[]> {
  const failed: unknown[] = []
  for (const id of await db.files.where('up').equals(0).primaryKeys()) {
    const f = await db.files.get(id)
    // Le dossier doit déjà être en ligne ; sinon le fichier partira au prochain passage.
    if (!f?.data || !(await db.docs.get(f.docId))?.rev) continue
    try {
      const { url } = await call('uploadUrl', { id, docId: f.docId, size: f.size }, token)
      const res = await fetch(url, { method: 'PUT', body: f.data }).catch(() => {
        throw new ApiError('OFFLINE', 'Connexion interrompue pendant l’envoi.')
      })
      if (!res.ok) throw new ApiError('STORAGE', 'Un fichier n’a pas pu être sauvegardé.')
      await call('uploadDone', { id }, token)
      await db.files.update(id, { up: 1 })
    } catch (e) {
      if (fatal(e)) throw e
      failed.push(e)
    }
    await count()
  }
  return failed
}

async function fetchOne(id: string, token: string): Promise<Bytes> {
  const { url } = await call('downloadUrl', { id }, token)
  const res = await fetch(url).catch(() => null)
  if (!res?.ok) throw new ApiError('OFFLINE', 'Téléchargement interrompu.')
  const data = new Uint8Array(await res.arrayBuffer())
  await db.files.update(id, { data })
  return data
}
async function downloadFiles(token: string): Promise<unknown[]> {
  const failed: unknown[] = []
  for (const id of await db.files.filter((x) => !x.data).primaryKeys()) {
    try {
      await fetchOne(id, token)
    } catch (e) {
      if (fatal(e)) throw e
      failed.push(e)
    }
    await count()
  }
  return failed
}

export function initSync() {
  setOnDirty(() => {
    void count()
    schedule()
  })
  setFetchRemote(async (id) => fetchOne(id, await ensureToken()))
  addEventListener('online', () => schedule(500))
  addEventListener('offline', () => hasServer && set({ phase: 'offline' }))
  schedule(300)
  setInterval(() => schedule(0), 5 * 60_000)
}
