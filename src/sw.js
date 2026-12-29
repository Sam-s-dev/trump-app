// Garde toute l'application sur le téléphone. La version et la liste des fichiers sont remplies à la construction (vite.config.ts).
const CACHE = 'warnox-__VERSION__'
const FILES = __FILES__
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))))
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('warnox-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return
  const key = e.request.mode === 'navigate' ? '/' : u.pathname
  e.respondWith(caches.open(CACHE).then((c) => c.match(key)).then((r) => r ?? fetch(e.request)))
})
