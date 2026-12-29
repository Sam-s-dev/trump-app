import { beforeEach, expect, test } from 'vitest'
import { testServer } from './server'

const keys = { mkPw: 'a', pkPw: 'b', mkRec: 'c', pkRec: 'd' }
const acc = { email: 'A@b.fr', salt: 'sel', auth: 'mdp', recAuth: 'secours', keys }
const uid = () => crypto.randomUUID()
const doc = (id: string, rev = 0, x = {}) => ({ id, head: 'h', dek: 'k', body: 'b', rev, gone: false, ...x })
let s: Awaited<ReturnType<typeof testServer>>
let t: string
beforeEach(async () => { s = await testServer(); t = (await s.rpc('register', acc)).token })

test('un seul compte, reprise d’inscription possible', async () => {
  expect((await s.rpc('register', { ...acc, email: 'z@b.fr' })).code).toBe('CLOSED')
  expect((await s.rpc('register', acc)).token).toBeTruthy()
  expect((await s.rpc('register', { ...acc, auth: 'autre' })).code).toBe('EXISTS')
})
test('connexion par mot de passe ou clé de secours, jamais avec une valeur fausse', async () => {
  expect((await s.rpc('login', { email: 'a@B.fr', kind: 'pw', auth: 'mdp' })).keys).toEqual(keys)
  expect((await s.rpc('login', { email: 'a@b.fr', kind: 'rec', auth: 'secours' })).token).toBeTruthy()
  expect((await s.rpc('login', { email: 'a@b.fr', kind: 'rec', auth: 'mdp' })).status).toBe(401)
  expect((await s.rpc('login', { email: 'a@b.fr', kind: 'x', auth: 'mdp' })).status).toBe(400)
})
test('blocage après 10 essais, même simultanés et même avec le bon mot de passe', async () => {
  await Promise.all(Array.from({ length: 12 }, () => s.rpc('login', { email: 'a@b.fr', kind: 'pw', auth: 'non' })))
  expect((await s.rpc('login', { email: 'a@b.fr', kind: 'pw', auth: 'mdp' })).status).toBe(429)
})
test('une adresse inconnue reçoit un sel stable', async () => {
  const a = await s.rpc('params', { email: 'inconnu@b.fr' })
  expect(a.salt).toBe((await s.rpc('params', { email: 'inconnu@b.fr' })).salt)
})
test('changer le mot de passe ferme les anciennes sessions', async () => {
  expect((await s.rpc('setPassword', { email: 'a@b.fr', kind: 'pw', proof: 'faux', salt: 's2', auth: 'n', keys })).status).toBe(401)
  expect((await s.rpc('setPassword', { email: 'a@b.fr', kind: 'rec', proof: 'secours', salt: 's2', auth: 'n', keys })).status).toBe(200)
  expect((await s.rpc('usage', {}, t)).code).toBe('AUTH')
  expect((await s.rpc('login', { email: 'a@b.fr', kind: 'pw', auth: 'n' })).status).toBe(200)
})
test('sans session valide, rien n’est lisible', async () => {
  for (const op of ['pull', 'push', 'uploadUrl', 'uploadDone', 'downloadUrl', 'usage'])
    expect((await s.rpc(op, { since: 0, id: uid() }, 'faux')).status).toBe(401)
  expect((await s.rpc('constructor', {}, t)).status).toBe(400)
})
test('révisions : une version périmée est refusée', async () => {
  const id = uid()
  expect((await s.rpc('push', { doc: doc(id) }, t)).rev).toBe(1)
  expect((await s.rpc('push', { doc: doc(id, 0) }, t)).conflict).toBe(true)
  expect((await s.rpc('push', { doc: doc(id, 1) }, t)).rev).toBe(2)
  expect((await s.rpc('push', { doc: doc(uid(), 4) }, t)).status).toBe(400)
})
test('un dossier supprimé ne revient pas et ses fichiers sont effacés, même après une panne', async () => {
  const id = uid(), f = uid()
  await s.rpc('push', { doc: doc(id) }, t)
  const { url } = await s.rpc('uploadUrl', { id: f, docId: id, size: 3 }, t)
  await s.fetch(url, { method: 'PUT', body: 'abc' })
  await s.rpc('uploadDone', { id: f }, t)
  s.ctl.removeFails = true
  const del = { doc: doc(id, 0, { gone: true, head: '', dek: '', body: '' }) }
  expect((await s.rpc('push', del, t)).rev).toBe(2)
  expect((await s.rpc('push', del, t)).rev).toBe(2)
  expect(s.objects.size).toBe(1)
  s.ctl.removeFails = false
  await s.rpc('push', { doc: doc(uid(), 0, { gone: true }) }, t)
  expect(s.objects.size).toBe(0)
  expect((await s.rpc('push', { doc: doc(id, 2) }, t)).conflict).toBe(true)
  expect((await s.rpc('downloadUrl', { id: f }, t)).status).toBe(404)
})
test('fichier incomplet refusé, quota respecté', async () => {
  const id = uid(), f = uid()
  await s.rpc('push', { doc: doc(id) }, t)
  const { url } = await s.rpc('uploadUrl', { id: f, docId: id, size: 5 }, t)
  await s.fetch(url, { method: 'PUT', body: 'abc' })
  expect((await s.rpc('uploadDone', { id: f }, t)).code).toBe('INCOMPLETE')
  expect((await s.rpc('uploadUrl', { id: uid(), docId: id, size: 9_999_999 }, t)).code).toBe('QUOTA')
  expect((await s.rpc('uploadUrl', { id: uid(), docId: uid(), size: 5 }, t)).status).toBe(400)
})
test('la récupération par pages ne saute rien', async () => {
  const ids = Array.from({ length: 230 }, uid)
  for (const [i, id] of ids.entries()) {
    await s.rpc('push', { doc: doc(id), counters: { 2026: i + 1 } }, t)
    if (i % 3 === 0) {
      const f = uid()
      const { url } = await s.rpc('uploadUrl', { id: f, docId: id, size: 1 }, t)
      await s.fetch(url, { method: 'PUT', body: 'x' })
      await s.rpc('uploadDone', { id: f }, t)
    }
  }
  const got = new Set<string>(), files = new Set<string>()
  let since = 0, more = true, c: any
  while (more) {
    const r = await s.rpc('pull', { since }, t)
    r.docs.forEach((d: any) => got.add(d.id)); r.files.forEach((x: any) => files.add(x.id))
    ;({ since, more, counters: c } = r)
  }
  expect(got.size).toBe(230); expect(files.size).toBe(77); expect(c).toEqual({ 2026: 230 })
  await s.rpc('push', { doc: doc(uid()), counters: { 2026: 5 } }, t)
  expect((await s.rpc('pull', { since }, t)).counters).toEqual({ 2026: 230 })
})
test('avec une clé d’installation, personne d’autre ne peut créer le compte', async () => {
  const x = await testServer({ setupKey: 'cle' })
  expect((await x.rpc('register', acc)).code).toBe('CLOSED')
  expect((await x.rpc('register', { ...acc, setup: 'autre' })).code).toBe('CLOSED')
  expect((await x.rpc('register', { ...acc, setup: 'cle' })).token).toBeTruthy()
})
