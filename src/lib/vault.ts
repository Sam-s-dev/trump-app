// Les clés. MK chiffre les dossiers ordinaires, PK les dossiers privés.
// PK n'existe en mémoire qu'entre un déverrouillage et le verrouillage suivant.
import { aesKey, b64, fromPassword, fromRecovery, newRecoveryCode, open, pinKey, random, seal, unb64, type Bytes } from './crypto'
import { db, getMeta, setMeta } from './db'
import { bio, isNative, secure } from './native'

export interface WrappedKeys {
  mkPw: string
  pkPw: string
  mkRec: string
  pkRec: string
}
export interface Account {
  email: string
  salt: string
  keys: WrappedKeys
  /** Présent tant que le compte n'a pas été créé en ligne. */
  pending?: { auth: string; recAuth: string }
}

let mkRaw: Bytes | null = null
let mk: CryptoKey | null = null
let pkRaw: Bytes | null = null
let pk: CryptoKey | null = null
const lockListeners = new Set<() => void>()

export const getMk = () => {
  if (!mk) throw new Error('Session fermée')
  return mk
}
export const getPk = () => pk
export const isUnlocked = () => pk !== null
export const onLockChange = (f: () => void) => (lockListeners.add(f), () => void lockListeners.delete(f))
const notify = () => lockListeners.forEach((f) => f())

export function lock() {
  if (!pk) return
  pkRaw?.fill(0)
  pkRaw = pk = null
  notify()
}
async function setPk(raw: Bytes) {
  pkRaw = raw
  pk = await aesKey(raw)
  notify()
}
async function setMk(raw: Bytes) {
  mkRaw = raw
  mk = await aesKey(raw)
  // Android : coffre matériel. Navigateur : clé non exportable, utilisable mais illisible.
  if (isNative) await secure.set('mk', b64(raw))
  else await setMeta('mk', mk)
}

export const getAccount = () => getMeta<Account>('account')

export type Stage = 'welcome' | 'reauth' | 'pin' | 'ready'
export async function boot(): Promise<Stage> {
  if (!(await getAccount())) return 'welcome'
  if (isNative) {
    const raw = await secure.get('mk').catch(() => null)
    if (!raw) return 'reauth'
    mkRaw = unb64(raw)
    mk = await aesKey(mkRaw)
  } else {
    mk = (await getMeta<CryptoKey>('mk')) ?? null
    if (!mk) return 'reauth'
  }
  return (await getMeta('pin')) ? 'ready' : 'pin'
}

export async function createAccount(email: string, password: string): Promise<string> {
  const salt = random(16)
  const code = newRecoveryCode()
  const [pw, rec] = await Promise.all([fromPassword(password, salt), fromRecovery(code)])
  const m = random(32)
  const p = random(32)
  const wrap = async (k: CryptoKey, r: Bytes) => b64(await seal(k, r))
  await setMk(m)
  await setPk(p)
  await setMeta('account', {
    email: email.trim().toLowerCase(),
    salt: b64(salt),
    keys: { mkPw: await wrap(pw.key, m), pkPw: await wrap(pw.key, p), mkRec: await wrap(rec.key, m), pkRec: await wrap(rec.key, p) },
    pending: { auth: pw.auth, recAuth: rec.auth },
  } satisfies Account)
  return code
}

/** Ouvre les clés d'un compte avec le mot de passe ou la clé de secours. */
export async function openAccount(acc: Account, by: { key: CryptoKey }, kind: 'pw' | 'rec') {
  let m: Bytes, p: Bytes
  try {
    m = await open(by.key, unb64(kind === 'pw' ? acc.keys.mkPw : acc.keys.mkRec))
    p = await open(by.key, unb64(kind === 'pw' ? acc.keys.pkPw : acc.keys.pkRec))
  } catch {
    throw new Error(kind === 'pw' ? 'Mot de passe incorrect.' : 'Clé de secours incorrecte.')
  }
  await setMk(m)
  await setPk(p)
  await setMeta('account', acc)
}

/** Vérifie l'identité sur l'appareil (code oublié, session perdue). Marche hors ligne. */
export async function verifyIdentity(secret: string, kind: 'pw' | 'rec') {
  const acc = (await getAccount())!
  await openAccount(acc, kind === 'pw' ? await fromPassword(secret, unb64(acc.salt)) : await fromRecovery(secret), kind)
}

/** Prépare de nouvelles enveloppes pour un nouveau mot de passe. Demande un coffre ouvert. */
export async function rewrapFor(password: string, email?: string, recovery?: string) {
  if (!mkRaw || !pkRaw) throw new Error('Déverrouillez d’abord les dossiers privés.')
  const acc = (await getAccount())!
  const salt = random(16)
  const pw = await fromPassword(password, salt)
  const next: Account = {
    ...acc,
    salt: b64(salt),
    keys: { ...acc.keys, mkPw: b64(await seal(pw.key, mkRaw)), pkPw: b64(await seal(pw.key, pkRaw)) },
  }
  if (email) next.email = email.trim().toLowerCase()
  const rec = recovery ? await fromRecovery(recovery) : null
  if (rec) {
    next.keys.mkRec = b64(await seal(rec.key, mkRaw))
    next.keys.pkRec = b64(await seal(rec.key, pkRaw))
  }
  if (next.pending) next.pending = { auth: pw.auth, recAuth: rec?.auth ?? next.pending.recAuth }
  return { next, auth: pw.auth, recAuth: rec?.auth }
}

// ── Code secret ────────────────────────────────────────────────────────────
interface PinRecord { salt: string; box: string }
interface Fails { count: number; last: number; until: number }
const WAITS = [30, 60, 300, 900, 3600] // secondes, à partir de la 5e erreur

export async function setPin(pin: string) {
  if (!pkRaw) throw new Error('Coffre fermé')
  const salt = random(16)
  // Double enveloppe : sans la clé matérielle du téléphone, impossible de tester les codes un par un.
  const inner = await seal(await pinKey(pin, salt), pkRaw)
  await setMeta('pin', { salt: b64(salt), box: b64(await seal(getMk(), inner)) } satisfies PinRecord)
  await db.meta.delete('fails')
}

export async function waitSeconds(): Promise<number> {
  const f = await getMeta<Fails>('fails')
  if (!f || !f.until) return 0
  const now = Date.now()
  if (now < f.last) return Math.ceil((f.until - f.last) / 1000) // horloge reculée : le délai reste dû
  return Math.max(0, Math.ceil((f.until - now) / 1000))
}

let checking: Promise<unknown> = Promise.resolve()
export function unlockWithPin(pin: string): Promise<void> {
  const run = checking.then(async () => {
    if ((await waitSeconds()) > 0) throw new Error('Trop d’erreurs. Patientez avant de réessayer.')
    const rec = (await getMeta<PinRecord>('pin'))!
    const f = (await getMeta<Fails>('fails')) ?? { count: 0, last: 0, until: 0 }
    // L'essai est compté avant la vérification : fermer l'app ne permet pas de l'annuler.
    const count = f.count + 1
    const now = Date.now()
    const until = count >= 5 ? now + WAITS[Math.min(count - 5, WAITS.length - 1)] * 1000 : 0
    await setMeta('fails', { count, last: now, until } satisfies Fails)
    const inner = await open(getMk(), unb64(rec.box))
    let raw: Bytes
    try {
      raw = await open(await pinKey(pin, unb64(rec.salt)), inner)
    } catch {
      throw new Error(count >= 5 ? 'Trop d’erreurs. Patientez avant de réessayer.' : `Code incorrect. Encore ${5 - count} essai${5 - count > 1 ? 's' : ''}.`)
    }
    await db.meta.delete('fails')
    await setPk(raw)
  })
  checking = run.catch(() => {})
  return run
}

export async function enableBio() {
  if (!pkRaw) throw new Error('Coffre fermé')
  await bio.enroll(b64(pkRaw))
}
export const unlockWithBio = async () => setPk(unb64(await bio.unlock()))

export async function wipeDevice() {
  lock()
  mkRaw = mk = null
  await bio.clear().catch(() => {})
  await secure.remove('mk')
  await secure.remove('token')
  await Promise.all([db.docs.clear(), db.files.clear(), db.meta.clear()])
}
