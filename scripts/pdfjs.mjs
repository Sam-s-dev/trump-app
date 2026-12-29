// Copie les ressources de pdf.js dans l'app pour qu'elles marchent sans réseau.
import { cpSync } from 'node:fs'
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`node_modules/pdfjs-dist/${d}`, `public/pdfjs/${d}`, { recursive: true })
