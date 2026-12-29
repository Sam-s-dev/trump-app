import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export type Query = (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>
export interface Storage {
  presign(method: 'GET' | 'PUT', key: string, size?: number): Promise<string>
  size(key: string): Promise<number | null>
  remove(key: string): Promise<void>
}
export interface Deps {
  query: Query
  storage: Storage
  secret: string
  maxUsers: number
  /** Si définie, créer un compte exige cette clé (connue du seul PC de déploiement). */
  setupKey?: string
  quota: number // octets de fichiers par compte
}

const MAX_FILE = 60 * 1024 * 1024
const PAGE = 100
const SESSION = '180 days'

class Fail extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}
const bad = (m = 'Requête invalide.') => new Fail(400, 'BAD', m)

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const uuid = (v: unknown) => { if (typeof v !== 'string' || !UUID.test(v)) throw bad(); return v.toLowerCase() }
const str = (v: unknown, max: number, min = 1) => { if (typeof v !== 'string' || v.length < min || v.length > max) throw bad(); return v }
const int = (v: unknown, max = Number.MAX_SAFE_INTEGER) => { if (!Number.isSafeInteger(v) || (v as number) < 0 || (v as number) > max) throw bad(); return v as number }
const email = (v: unknown) => { const e = str(v, 254, 3).trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(e)) throw bad('Adresse e-mail invalide.'); return e }
const wrapped = (v: any) => Object.fromEntries(['mkPw', 'pkPw', 'mkRec', 'pkRec'].map((k) => [k, str(v?.[k], 200)]))
function counters(v: any): Record<string, number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  return Object.fromEntries(Object.entries(v).filter(([y]) => /^\d{4}$/.test(y)).slice(0, 50).map(([y, n]) => [y, int(n, 1e7)]))
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
function hash(secret: string) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${scryptSync(secret, salt, 32).toString('hex')}`
}
function matches(secret: string, stored: string) {
  const [salt, want] = stored.split(':')
  return timingSafeEqual(scryptSync(secret, Buffer.from(salt, 'hex'), 32), Buffer.from(want, 'hex'))
}

export function makeHandler(d: Deps) {
  const q = d.query
  const objectKey = (user: string, file: string) => `${user}/${file}`

  async function session(userId: string) {
    const token = randomBytes(32).toString('base64url')
    await q(`insert into sessions(token_hash, user_id, expires_at) values ($1, $2, now() + interval '${SESSION}')`, [sha(token), userId])
    await q('delete from sessions where expires_at < now()')
    return token
  }

  /** Vérifie mot de passe ou clé de secours. 10 échecs en 15 minutes bloquent l'adresse. */
  async function identify(mail: string, kind: unknown, auth: unknown) {
    if (kind !== 'pw' && kind !== 'rec') throw bad()
    const secret = str(auth, 100)
    await q(`delete from login_attempts where at < now() - interval '1 day'`)
    // Compté avant la vérification, pour que des essais simultanés ne passent pas sous la limite.
    await q('insert into login_attempts(email) values ($1)', [mail])
    const { rows: [n] } = await q(`select count(*)::int as n from login_attempts where email = $1 and at > now() - interval '15 minutes'`, [mail])
    if (n.n > 10) throw new Fail(429, 'WAIT', 'Trop d’essais. Réessayez dans 15 minutes.')
    const { rows: [u] } = await q('select * from users where email = $1', [mail])
    if (!u || !matches(secret, kind === 'pw' ? u.auth_hash : u.rec_hash))
      throw new Fail(401, 'CREDENTIALS', kind === 'pw' ? 'E-mail ou mot de passe incorrect.' : 'E-mail ou clé de secours incorrects.')
    await q('delete from login_attempts where email = $1', [mail])
    return u
  }

  async function sweep() {
    const { rows } = await q('select key from trash_objects order by queued_at limit 20')
    for (const { key } of rows) {
      try {
        await d.storage.remove(key)
        await q('delete from trash_objects where key = $1', [key])
      } catch (e) {
        console.error('effacement reporté', e)
      }
    }
  }

  const open: Record<string, (b: any) => Promise<object>> = {
    async params(b) {
      const mail = email(b.email)
      const { rows: [u] } = await q('select salt from users where email = $1', [mail])
      // Sel factice mais stable : impossible de deviner si une adresse a un compte.
      return { salt: u?.salt ?? createHmac('sha256', d.secret).update(mail).digest().subarray(0, 16).toString('base64') }
    },
    async register(b) {
      if (d.setupKey && sha(String(b.setup)) !== sha(d.setupKey)) throw new Fail(403, 'CLOSED', 'Les inscriptions sont fermées.')
      const v = [email(b.email), str(b.salt, 50), hash(str(b.auth, 100)), hash(str(b.recAuth, 100)), JSON.stringify(wrapped(b.keys)), d.maxUsers]
      const { rows: [same] } = await q('select * from users where email = $1', [v[0]])
      if (same) {
        // Réponse perdue lors d'une première inscription : le même appareil peut la reprendre.
        if (same.salt === b.salt && matches(b.auth, same.auth_hash)) return { token: await session(same.id) }
        throw new Fail(409, 'EXISTS', 'Un compte existe déjà avec cette adresse. Utilisez « J’ai déjà un compte ».')
      }
      const { rows: [u] } = await q(
        `insert into users(email, salt, auth_hash, rec_hash, keys)
         select $1, $2, $3, $4, $5::jsonb where (select count(*) from users) < $6::int
         on conflict (email) do nothing returning id`, v)
      if (!u) throw new Fail(403, 'CLOSED', 'Les inscriptions sont fermées : cette application est réservée à un seul compte.')
      return { token: await session(u.id) }
    },
    async login(b) {
      const u = await identify(email(b.email), b.kind, b.auth)
      return { token: await session(u.id), keys: u.keys }
    },
    /** Change le mot de passe et, si demandé, l'adresse et la clé de secours. */
    async setPassword(b) {
      const next = [str(b.salt, 50), hash(str(b.auth, 100)), JSON.stringify(wrapped(b.keys)), b.newEmail ? email(b.newEmail) : null, b.recAuth ? hash(str(b.recAuth, 100)) : null]
      const u = await identify(email(b.email), b.kind, b.proof)
      const { rows: [taken] } = await q('select 1 from users where email = $1 and id <> $2', [next[3], u.id])
      if (taken) throw new Fail(409, 'EXISTS', 'Cette adresse est déjà utilisée.')
      await q('update users set salt = $2, auth_hash = $3, keys = $4::jsonb, email = coalesce($5, email), rec_hash = coalesce($6, rec_hash) where id = $1', [u.id, ...next])
      await q('delete from sessions where user_id = $1', [u.id])
      return {}
    },
  }

  const authed: Record<string, (user: string, b: any) => Promise<object>> = {
    async pull(user, b) {
      const since = int(b.since)
      const { rows: docs } = await q('select id, head, dek, body, rev, gone, seq from docs where user_id = $1 and seq > $2 order by seq limit $3', [user, since, PAGE])
      const { rows: files } = await q('select id, doc_id, size, seq from files where user_id = $1 and ready and seq > $2 order by seq limit $3', [user, since, PAGE])
      const { rows: [u] } = await q('select counters from users where id = $1', [user])
      // Si une liste est tronquée, on n'avance que jusqu'à la fin de celle-ci pour ne rien sauter.
      const ends = [docs, files].filter((l) => l.length === PAGE).map((l) => Number(l[PAGE - 1].seq))
      const all = [...docs, ...files].map((r) => Number(r.seq))
      const next = ends.length ? Math.min(...ends) : Math.max(since, ...all)
      const keep = (r: any) => Number(r.seq) <= next
      return {
        docs: docs.filter(keep).map(({ seq, ...r }) => r),
        files: files.filter(keep).map((f) => ({ id: f.id, docId: f.doc_id, size: Number(f.size) })),
        counters: u.counters, since: next, more: ends.length > 0,
      }
    },
    async push(user, b) {
      const w = b.doc ?? {}
      const id = uuid(w.id)
      const gone = w.gone === true
      const v = [id, user, str(w.head, 20_000, 0), str(w.dek, 500, 0), str(w.body, 3_500_000, 0), int(w.rev, 1e9), gone]
      const c = counters(b.counters)
      if (Object.keys(c).length)
        await q(`update users set counters = (
            select jsonb_object_agg(k, greatest(coalesce((counters->>k)::int, 0), coalesce(($2::jsonb->>k)::int, 0)))
            from (select jsonb_object_keys(counters) k union select jsonb_object_keys($2::jsonb)) s
          ) where id = $1`, [user, JSON.stringify(c)])
      // Une seule requête : la révision attendue est vérifiée et incrémentée de façon atomique.
      // Un dossier supprimé définitivement ne revient jamais ; une suppression passe toujours.
      const { rows: [r] } = await q(
        `insert into docs(id, user_id, head, dek, body, rev, gone)
         select $1, $2, $3, $4, $5, 1, $7
         where $6::int = 0 or exists (select 1 from docs where id = $1)
         on conflict (id) do update set head = $3, dek = $4, body = $5, gone = $7, rev = docs.rev + 1,
           seq = nextval('change_seq'), updated_at = now()
         where docs.user_id = $2 and (($7 and not docs.gone) or (docs.rev = $6::int and not docs.gone))
         returning rev`, v)
      if (!r) {
        const { rows: [cur] } = await q('select rev, gone from docs where id = $1 and user_id = $2', [id, user])
        if (cur?.gone && gone) return { rev: cur.rev }
        if (!cur) throw bad()
        return { conflict: true }
      }
      if (gone) {
        await q(`with f as (delete from files where doc_id = $1 and user_id = $2 returning id)
                 insert into trash_objects(key) select $2::text || '/' || id from f on conflict do nothing`, [id, user])
        await sweep()
      }
      return { rev: r.rev }
    },
    async uploadUrl(user, b) {
      const id = uuid(b.id), doc = uuid(b.docId), size = int(b.size, MAX_FILE)
      if (!size) throw bad()
      const { rows: [dossier] } = await q('select gone from docs where id = $1 and user_id = $2', [doc, user])
      if (!dossier || dossier.gone) throw bad('Dossier introuvable.')
      const { rows: [u] } = await q('select coalesce(sum(size), 0)::float8 as used from files where user_id = $1 and id <> $2', [user, id])
      if (u.used + size > d.quota) throw new Fail(413, 'QUOTA', 'Espace de sauvegarde plein. Vos dossiers restent sur ce téléphone.')
      const { rows: [f] } = await q(
        `insert into files(id, user_id, doc_id, size) values ($1, $2, $3, $4)
         on conflict (id) do update set size = excluded.size where files.user_id = $2 and files.doc_id = $3 returning id`, [id, user, doc, size])
      if (!f) throw bad()
      return { url: await d.storage.presign('PUT', objectKey(user, id), size) }
    },
    async uploadDone(user, b) {
      const id = uuid(b.id)
      const { rows: [f] } = await q('select size, ready from files where id = $1 and user_id = $2', [id, user])
      if (!f) throw bad('Fichier inconnu.')
      if (f.ready) return {}
      if ((await d.storage.size(objectKey(user, id))) !== Number(f.size)) throw new Fail(409, 'INCOMPLETE', 'Fichier reçu incomplet.')
      await q(`update files set ready = true, seq = nextval('change_seq') where id = $1`, [id])
      return {}
    },
    async downloadUrl(user, b) {
      const id = uuid(b.id)
      const { rows: [f] } = await q('select id from files where id = $1 and user_id = $2 and ready', [id, user])
      if (!f) throw new Fail(404, 'MISSING', 'Fichier introuvable en ligne.')
      return { url: await d.storage.presign('GET', objectKey(user, id)) }
    },
    async usage(user) {
      const { rows: [u] } = await q('select coalesce(sum(size), 0)::float8 as used from files where user_id = $1', [user])
      return { used: u.used, quota: d.quota }
    },
  }

  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type, authorization',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-max-age': '86400',
    'cache-control': 'no-store',
  }
  const json = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } })

  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (req.method !== 'POST') return json(405, { code: 'BAD', message: 'WARNOX' })
    try {
      const b: any = await req.json().catch(() => { throw bad() })
      const op = String(b?.op)
      if (Object.hasOwn(open, op)) return json(200, await open[op](b))
      if (!Object.hasOwn(authed, op)) throw bad()
      const token = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
      const { rows: [s] } = await q(`update sessions set expires_at = now() + interval '${SESSION}' where token_hash = $1 and expires_at > now() returning user_id`, [sha(token)])
      if (!s) throw new Fail(401, 'AUTH', 'Reconnectez-vous pour reprendre la sauvegarde.')
      return json(200, await authed[op](s.user_id, b))
    } catch (e) {
      if (e instanceof Fail) return json(e.status, { code: e.code, message: e.message })
      console.error(e)
      return json(500, { code: 'SERVER', message: 'Erreur du serveur. Réessayez plus tard.' })
    }
  }
}
