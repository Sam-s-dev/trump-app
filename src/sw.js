// Garde toute l'application sur le téléphone. La version et la liste des fichiers sont remplies à la construction (vite.config.ts).
const CACHE = 'warnox-__VERSION__'
const FILES = __FILES__
// Par petits groupes et avec reprise : l'hébergeur refuse trop de demandes simultanées.
async function fill() {
  const c = await caches.open(CACHE)
  const todo = [...FILES]
  const worker = async () => {
    for (let f; (f = todo.shift()); ) {
      for (let n = 0; ; n++) {
        const r = await fetch(f, { cache: 'reload' }).catch(() => null)
        if (r?.ok) { await c.put(f, r); break }
        if (n === 4) throw new Error('Fichier manquant : ' + f)
        await new Promise((ok) => setTimeout(ok, 500 * 2 ** n))
      }
    }
  }
  await Promise.all([1, 2, 3, 4, 5].map(worker))
}
self.addEventListener('install', (e) => e.waitUntil(fill()))
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('warnox-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return
  const key = e.request.mode === 'navigate' ? '/' : u.pathname
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(key)
    if (hit) return hit
    const r = await fetch(e.request)
    if (r.ok && key.startsWith('/pdfjs/')) await c.put(key, r.clone())
    return r
  }))
})
