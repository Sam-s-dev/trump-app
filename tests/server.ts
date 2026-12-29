// Vrai Postgres (PGlite) et stockage en mémoire, pour tester serveur et téléphone ensemble.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { makeHandler, type Deps } from '../server/src/app.ts'

// Un seul Postgres par fichier de tests, vidé entre chaque test.
const shared = (async () => {
  const pgl = new PGlite()
  await pgl.exec(readFileSync('server/schema.sql', 'utf8'))
  return pgl
})()

export async function testServer(over: Partial<Deps> = {}) {
  const pgl = await shared
  await pgl.exec('truncate users, sessions, docs, files, trash_objects, login_attempts cascade; alter sequence change_seq restart')
  const objects = new Map<string, Uint8Array>()
  const ctl = { removeFails: false, online: true, putFails: false }
  const handler = makeHandler({
    query: (s, p) => pgl.query(s, p as any[]) as any,
    storage: {
      presign: async (m, k) => `https://s3.test/${k}?m=${m}`,
      size: async (k) => objects.get(k)?.length ?? null,
      remove: async (k) => { if (ctl.removeFails) throw new Error('panne'); objects.delete(k) },
    },
    secret: 'test', maxUsers: 1, quota: 10_000_000, ...over,
  })
  const fetch = async (url: any, init: any = {}): Promise<Response> => {
    if (!ctl.online) throw new TypeError('réseau')
    const u = new URL(String(url))
    if (u.host !== 's3.test') return handler(new Request(u, init))
    const k = u.pathname.slice(1)
    if (init.method === 'PUT') {
      if (ctl.putFails) return new Response(null, { status: 500 })
      objects.set(k, new Uint8Array(await new Response(init.body).arrayBuffer()))
      return new Response()
    }
    return objects.has(k) ? new Response(objects.get(k) as any) : new Response(null, { status: 404 })
  }
  const rpc = async (op: string, body: object = {}, token = '') => {
    const r = await handler(new Request('https://x/api/rpc', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ op, ...body }) }))
    return { status: r.status, ...(await r.json()) } as any
  }
  return { pgl, objects, ctl, fetch, rpc }
}
