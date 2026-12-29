// Le code réel du téléphone (coffre, dossiers, synchro) contre le code réel du serveur.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, expect, test, vi } from 'vitest'
import { testServer } from './server'

vi.stubEnv('VITE_API_URL', 'https://api.test')
let srv: Awaited<ReturnType<typeof testServer>>
async function phone() {
  vi.resetModules()
  const { default: Dexie } = await import('dexie')
  Dexie.dependencies.indexedDB = new IDBFactory()
  return { vault: await import('../src/lib/vault'), store: await import('../src/lib/store'), sync: await import('../src/lib/sync'), db: (await import('../src/lib/db')).db }
}
type Phone = Awaited<ReturnType<typeof phone>>
const fiche = (title: string) => ({ title, sender: 'Mairie', arrivedAt: '2026-12-29', category: 'Courrier', color: '#000', note: '' })
const bytes = (s: string) => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>
const file = (s: string) => ({ kind: 'image' as const, name: 'p1.jpg', pages: 1, data: bytes(s) })
async function fresh(p: Phone) {
  const code = await p.vault.createAccount('moi@test.fr', 'motdepasse')
  await p.vault.setPin('123456')
  await p.store.start()
  return code
}
const wait = async (p: Phone) => { await p.store.settled(); await p.sync.syncNow() }

beforeEach(async () => { srv = await testServer(); vi.stubGlobal('fetch', srv.fetch) })

test('parcours complet hors ligne, puis tout revient sur un nouveau téléphone', async () => {
  srv.ctl.online = false
  const a = await phone()
  await fresh(a)
  const pub = await a.store.createDoc(fiche('Facture'), [file('page publique')])
  const priv = await a.store.createDoc(fiche('Divorce'), [file('page secrète')])
  await expect(a.store.classify(pub, 'public')).rejects.toThrow('traité')
  for (const id of [pub, priv]) { await a.store.startWork(id); await a.store.markTreated(id) }
  await a.store.classify(pub, 'public')
  await a.store.classify(priv, 'prive')
  await wait(a)
  expect(srv.objects.size).toBe(0)
  srv.ctl.online = true
  await wait(a)
  expect(srv.objects.size).toBe(2)
  // Le serveur ne contient rien de lisible.
  const dump = JSON.stringify([(await srv.pgl.query('select * from docs')).rows, [...srv.objects.values()].map((o) => Buffer.from(o).toString('latin1'))])
  for (const w of ['Divorce', 'Facture', 'WNX', 'page']) expect(dump).not.toContain(w)

  const b = await phone()
  await expect(b.sync.login('moi@test.fr', 'mauvais', 'pw')).rejects.toThrow('incorrect')
  await b.sync.login('moi@test.fr', 'motdepasse', 'pw')
  await b.vault.setPin('654321')
  await b.store.start()
  await wait(b)
  expect(await b.db.files.filter((f) => !f.data).count()).toBe(0)
  srv.ctl.online = false
  expect(new TextDecoder().decode(await b.store.readFile(priv, b.store.getDoc(priv)!.body!.files[0].id))).toBe('page secrète')
  expect(b.store.getDoc(pub)).toMatchObject({ num: 'WNX-2026-0001', state: 'traite', space: 'public' })
  srv.ctl.online = true
  const n = await b.store.createDoc(fiche('Suite'), [])
  expect(b.store.getDoc(n)!.num).toBe('WNX-2026-0003')
})

test('dossier privé : rien n’est accessible une fois verrouillé', async () => {
  const p = await phone()
  await fresh(p)
  const id = await p.store.createDoc(fiche('Divorce'), [file('secret')])
  await p.store.markTreated(id)
  await p.store.classify(id, 'prive')
  const fid = p.store.getDoc(id)!.body!.files[0].id
  await p.store.readFile(id, fid)
  p.vault.lock()
  expect(p.store.getDoc(id)!.body).toBeNull()
  await expect(p.store.readFile(id, fid)).rejects.toThrow('verrouillé')
  await expect(p.store.reopen(id)).rejects.toThrow('verrouillé')
  expect(p.store.search(p.store.allDocs(), { text: 'divorce' })).toHaveLength(0)
  expect(p.store.search(p.store.allDocs(), { text: 'wnx-2026-0001' })).toHaveLength(1)
  await p.vault.unlockWithPin('123456')
  await p.store.load()
  expect(p.store.getDoc(id)!.body!.title).toBe('Divorce')
})

test('5 codes erronés bloquent, même avec le bon code et l’horloge reculée', async () => {
  const p = await phone()
  await fresh(p)
  p.vault.lock()
  for (let i = 0; i < 5; i++) await expect(p.vault.unlockWithPin('000000')).rejects.toThrow()
  await expect(p.vault.unlockWithPin('123456')).rejects.toThrow('Patientez')
  const now = Date.now()
  const spy = vi.spyOn(Date, 'now').mockReturnValue(now - 1e9)
  expect(await p.vault.waitSeconds()).toBeGreaterThan(0)
  spy.mockReturnValue(now + 40_000)
  await p.vault.unlockWithPin('123456')
  spy.mockRestore()
  expect(p.vault.isUnlocked()).toBe(true)
})

test('code oublié : mot de passe ou clé de secours, puis nouveau code', async () => {
  const p = await phone()
  const code = await fresh(p)
  p.vault.lock()
  await expect(p.vault.verifyIdentity('non', 'pw')).rejects.toThrow()
  await p.vault.verifyIdentity(code.toLowerCase().replaceAll('-', ' '), 'rec')
  await p.vault.setPin('999999')
  p.vault.lock()
  await p.vault.unlockWithPin('999999')
  await wait(p)
  await p.sync.changePassword(code, 'rec', 'nouveau-mdp')
  const b = await phone()
  await expect(b.sync.login('moi@test.fr', 'motdepasse', 'pw')).rejects.toThrow()
  await b.sync.login('moi@test.fr', 'nouveau-mdp', 'pw')
  // Paramètres : nouvelle adresse et nouvelle clé de secours, même mot de passe.
  await b.sync.changePassword('nouveau-mdp', 'pw', 'nouveau-mdp', 'Neuf@test.fr', 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ23')
  const c = await phone()
  await expect(c.sync.login('neuf@test.fr', code, 'rec')).rejects.toThrow()
  await expect(c.sync.login('moi@test.fr', 'nouveau-mdp', 'pw')).rejects.toThrow()
  await c.sync.login('neuf@test.fr', 'abcd efgh jkmn pqrs tvwx yz23', 'rec')
  await c.sync.login('neuf@test.fr', 'nouveau-mdp', 'pw')
})

test('conflit entre deux téléphones : la dernière modification gagne, sans perte de dossier', async () => {
  const a = await phone()
  await fresh(a)
  const id = await a.store.createDoc(fiche('V1'), [])
  await wait(a)
  const b = await phone()
  await b.sync.login('moi@test.fr', 'motdepasse', 'pw')
  await b.vault.setPin('111111'); await b.store.start(); await wait(b)
  await a.store.update(id, null, (d) => void (d.body.title = 'A'))
  await new Promise((r) => setTimeout(r, 5))
  await b.store.update(id, null, (d) => void (d.body.title = 'B'))
  await b.store.createDoc(fiche('neuf b'), []); await a.store.createDoc(fiche('neuf a'), [])
  await wait(b); await wait(a); await wait(a); await wait(b)
  for (const p of [a, b]) {
    expect(p.store.getDoc(id)!.body!.title).toBe('B')
    const nums = p.store.allDocs().map((d) => d.num)
    expect(nums).toHaveLength(3); expect(new Set(nums).size).toBe(3)
  }
})

test('corbeille : purge après 30 jours, numéro jamais réutilisé, coupure pendant l’envoi reprise', async () => {
  const p = await phone()
  await fresh(p)
  const id = await p.store.createDoc(fiche('Vieux'), [file('x')])
  srv.ctl.putFails = true
  await wait(p)
  expect(await p.db.files.where('up').equals(0).count()).toBe(1)
  srv.ctl.putFails = false
  await wait(p)
  expect(srv.objects.size).toBe(1)
  await p.store.trash(id)
  await p.store.purgeExpired(Date.now() + 29 * 864e5)
  expect(p.store.getDoc(id)).toBeTruthy()
  await p.store.purgeExpired(Date.now() + 31 * 864e5)
  await wait(p)
  expect(srv.objects.size).toBe(0)
  const n = await p.store.createDoc(fiche('Neuf'), [])
  expect(p.store.getDoc(n)!.num).toBe('WNX-2026-0002')
})

test('verrouiller pendant un chargement ne ramène aucun titre privé', async () => {
  const p = await phone()
  await fresh(p)
  const id = await p.store.createDoc(fiche('Divorce'), [file('secret')])
  await p.store.markTreated(id)
  await p.store.classify(id, 'prive')
  const fid = p.store.getDoc(id)!.body!.files[0].id
  for (let ms = 0; ms < 12; ms++) {
    await p.vault.verifyIdentity('motdepasse', 'pw')
    const loading = p.store.load()
    await new Promise((r) => setTimeout(r, ms))
    p.vault.lock()
    await loading
    await p.store.load()
    expect(p.store.getDoc(id)!.body).toBeNull()
    await expect(p.store.readFile(id, fid)).rejects.toThrow('verrouillé')
  }
})

test('une modification faite pendant un chargement n’est pas perdue', async () => {
  const p = await phone()
  await fresh(p)
  const id = await p.store.createDoc(fiche('Avant'), [])
  const loading = p.store.load()
  await p.store.update(id, null, (d) => void (d.body.title = 'Après'))
  await loading
  expect(p.store.getDoc(id)!.body!.title).toBe('Après')
})

test('espace en ligne plein : la récupération des autres fichiers continue', async () => {
  srv = await testServer({ quota: 60 }); vi.stubGlobal('fetch', srv.fetch)
  const a = await phone()
  await fresh(a)
  await a.store.createDoc(fiche('petit'), [file('ok')])
  await wait(a)
  const b = await phone()
  await b.sync.login('moi@test.fr', 'motdepasse', 'pw')
  await b.vault.setPin('111111'); await b.store.start()
  await b.db.files.put({ id: crypto.randomUUID(), docId: 'orphelin', size: 1, up: 0, data: bytes('x') })
  await b.store.start()
  expect(await b.db.files.count()).toBe(0)
  await b.store.createDoc(fiche('gros'), [file('x'.repeat(200))])
  await wait(b)
  expect(await b.db.files.where('up').equals(0).count()).toBe(1)
  expect(await b.db.files.filter((f) => !f.data).count()).toBe(0)
})

test('recherche : mots des documents, expression exacte, période, et rien de privé une fois verrouillé', async () => {
  const p = await phone()
  await fresh(p)
  const S = p.store
  const a = await S.createDoc({ ...fiche('Bail'), arrivedAt: '2026-03-10' }, [])
  const b = await S.createDoc({ ...fiche('Divorce'), arrivedAt: '2025-11-02' }, [])
  const pages = (...t: string[]) => t.map((raw, i) => ({ key: 'f:' + i, raw, low: S.fold(raw) }))
  const put = () => {
    S.words.set(a, { sig: '', pages: pages('Page de garde', 'Le dépôt de garantie est restitué sous deux mois.') })
    S.words.set(b, { sig: '', pages: pages('La garantie du jugement') })
  }
  put()
  const ids = (q: any) => S.search(S.allDocs(), { text: '', ...q }).map((h) => h.doc.id).sort()
  expect(ids({ text: 'GARANTIE depot' })).toEqual([a])
  expect(S.search(S.allDocs(), { text: 'depot' })[0]).toMatchObject({ page: 1, match: 'dépôt' })
  expect(ids({ text: '"dépôt de garantie"' })).toEqual([a])
  expect(ids({ text: '« garantie de dépôt »' })).toEqual([])
  expect(ids({ text: 'garantie mairie' })).toEqual([a, b].sort())
  expect(ids({ from: '2026-01-01', to: '2026-12-31' })).toEqual([a])
  await S.markTreated(b)
  expect(ids({ by: 'treated', from: '2026-01-01' })).toHaveLength(1)
  await S.classify(b, 'prive')
  expect(ids({ text: 'jugement' })).toEqual([b])
  p.vault.lock()
  expect(S.words.has(b)).toBe(false)
  expect(ids({ text: 'jugement' })).toEqual([])
})
