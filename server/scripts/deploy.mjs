// Construit l'application et met tout en ligne chez Neon : npm run deploy
import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
const server = new URL('..', import.meta.url), root = new URL('../..', import.meta.url)
const run = (cmd, cwd, env = {}) => execSync(cmd, { cwd, stdio: 'inherit', env: { ...process.env, ...env } })
if (!existsSync(new URL('.env', server))) throw new Error('server/.env manque : lancez « npx neon env pull » dans server/ puis ajoutez APP_SECRET.')
process.loadEnvFile(new URL('.env', server))
run('npm run build', root, { VITE_API_URL: 'self' })
run('node scripts/web.mjs', server)
run('node scripts/init.mjs', server)
run('npx neon deploy --yes --env .env --no-env-pull', server)
