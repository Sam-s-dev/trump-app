import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

/** Écrit sw.js avec la liste de tous les fichiers, pour un premier lancement suivi d'un usage sans réseau. */
function offline() {
  let dir = 'dist'
  return {
    name: 'warnox-offline',
    apply: 'build' as const,
    configResolved: (c: { build: { outDir: string } }) => void (dir = c.build.outDir),
    closeBundle() {
      const files = readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && !/^(sw\.js|LICENSE.*)$|cyrillic|greek|vietnamese/.test(f.name))
        .map((f) => join(f.parentPath, f.name)).filter((f) => !/[\\/]cmaps[\\/]/.test(f)).sort()
      const hash = createHash('sha256')
      for (const f of files) hash.update(readFileSync(f))
      const urls = files.map((f) => '/' + relative(dir, f).replaceAll('\\', '/')).map((u) => (u === '/index.html' ? '/' : u))
      writeFileSync(join(dir, 'sw.js'), readFileSync('src/sw.js', 'utf8').replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(urls)))
    },
  }
}

export default defineConfig({
  plugins: [react(), offline()],
  build: { target: 'chrome100', chunkSizeWarningLimit: 2000 },
  test: { testTimeout: 30000, hookTimeout: 30000 },
})
