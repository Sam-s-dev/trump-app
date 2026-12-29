// Chiffrement : AES-256-GCM pour les données, PBKDF2 pour les secrets tapés par l'utilisateur.
export type Bytes = Uint8Array<ArrayBuffer>

const te = new TextEncoder()
const td = new TextDecoder()
const PBKDF2_ROUNDS = 600_000

export const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n))

export function b64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
export function unb64(s: string): Bytes {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export const aesKey = (raw: Bytes) =>
  crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])

/** Résultat : 12 octets d'IV suivis du texte chiffré et de son sceau d'intégrité. */
export async function seal(key: CryptoKey, data: Bytes): Promise<Bytes> {
  const iv = random(12)
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data))
  const out = new Uint8Array(12 + ct.length)
  out.set(iv)
  out.set(ct, 12)
  return out
}
/** Lève une erreur si la clé est mauvaise ou si les données ont été modifiées. */
export async function open(key: CryptoKey, box: Bytes): Promise<Bytes> {
  return new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12) }, key, box.subarray(12)),
  )
}

export const sealJson = (k: CryptoKey, v: unknown) => seal(k, te.encode(JSON.stringify(v)) as Bytes)
export const openJson = async <T>(k: CryptoKey, b: Bytes): Promise<T> => JSON.parse(td.decode(await open(k, b)))

async function stretch(secret: string, salt: Bytes): Promise<Bytes> {
  const k = await crypto.subtle.importKey('raw', te.encode(secret), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ROUNDS }, k, 256),
  )
}
async function expand(root: Bytes, label: string): Promise<Bytes> {
  const k = await crypto.subtle.importKey('raw', root, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: te.encode('warnox:' + label) },
      k,
      256,
    ),
  )
}

export const pinKey = async (pin: string, salt: Bytes) => aesKey(await stretch(pin, salt))

/**
 * Deux secrets indépendants sortent du mot de passe : `auth` est envoyé au serveur pour se connecter,
 * `key` ouvre les clés et ne quitte jamais le téléphone. L'un ne permet pas de retrouver l'autre.
 */
export async function fromPassword(password: string, salt: Bytes) {
  const root = await stretch(password.normalize('NFKC'), salt)
  return { auth: b64(await expand(root, 'auth')), key: await aesKey(await expand(root, 'enc')) }
}

const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ0123456789' // sans I, L, O, U : pas d'ambiguïté à la recopie
export function newRecoveryCode(): string {
  const c = [...random(24)].map((x) => ALPHABET[x & 31]).join('')
  return c.match(/.{4}/g)!.join('-')
}
export async function fromRecovery(code: string) {
  const clean = code
    .toUpperCase()
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/[^A-Z0-9]/g, '')
  const root = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(clean)))
  return { auth: b64(await expand(root, 'rec-auth')), key: await aesKey(await expand(root, 'rec-enc')) }
}
