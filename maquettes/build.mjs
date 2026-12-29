// Injecte les icônes Hugeicons dans la maquette : node maquettes/build.mjs
import { readFileSync, writeFileSync } from 'node:fs'
const names = { home:'Home01',search:'Search01',gear:'Settings02',inbox:'InboxDownload',work:'FolderOpen',stamp:'Stamp02',lib:'FolderLibrary',lock:'SquareLock02',back:'ArrowLeft01',next:'ArrowRight01',book:'BookOpen01',mark:'Bookmark01',note:'StickyNote02',high:'Highlighter',add:'Add01',bell:'Notification02',bin:'Delete02',scan:'ScanImage',finger:'FingerPrint',cloud:'CloudSavingDone01' }
const out = {}
for (const [k, n] of Object.entries(names)) {
  const { default: icon } = await import(`../node_modules/@hugeicons/core-free-icons/dist/esm/${n}Icon.js`)
  out[k] = icon.map(([t, { key, ...a }]) => `<${t} ${Object.entries(a).map(([p, v]) => `${p.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}="${v}"`).join(' ')}/>`).join('')
}
writeFileSync(new URL('chartes.html', import.meta.url), readFileSync(new URL('source.html', import.meta.url), 'utf8').replace('/*ICONS*/{}', () => JSON.stringify(out)))
