// Emballe l'application construite dans la fonction Neon : node scripts/web.mjs [dossier] [sortie]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
const [dir = '../dist', out = 'src/web.gen.ts'] = process.argv.slice(2)
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' }
const files = {}
for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
  if (!f.isFile()) continue
  const p = join(f.parentPath, f.name)
  files['/' + relative(dir, p).replaceAll('\\', '/')] = { type: T[extname(p)] ?? 'application/octet-stream', gz: gzipSync(readFileSync(p), { level: 9 }).toString('base64') }
}
writeFileSync(out, `import type { WebFiles } from './web.js'\nexport const files: WebFiles = ${JSON.stringify(files)}\n`)
console.log(Object.keys(files).length, 'fichiers emballés')
