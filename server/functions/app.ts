import pg from 'pg'
import { attachDatabasePool } from '@neon/functions'
import { makeHandler } from '../src/app.js'
import { s3 } from '../src/storage.js'
import { files } from '../src/web.gen.js'
import { makeWeb } from '../src/web.js'

const env = (k: string) => {
  const v = process.env[k]
  if (!v) throw new Error(`Variable manquante : ${k}`)
  return v
}
const pool = new pg.Pool({ connectionString: env('DATABASE_URL'), max: 5 })
attachDatabasePool(pool)

// DATABASE_URL et AWS_* sont fournis par Neon ; APP_SECRET vient de neon.ts.
const web = makeWeb(files)
const api = makeHandler({
  query: (sql, params) => pool.query(sql, params as any[]),
  storage: s3({
    endpoint: env('AWS_ENDPOINT_URL_S3'), region: env('AWS_REGION'), bucket: 'warnox',
    id: env('AWS_ACCESS_KEY_ID'), secret: env('AWS_SECRET_ACCESS_KEY'),
  }),
  secret: env('APP_SECRET'),
  setupKey: env('APP_SECRET'),
  maxUsers: 1,
  quota: 4500 * 1024 * 1024, // sous les 5 Go gratuits de Neon
})
export default { fetch: (req: Request) => (new URL(req.url).pathname.startsWith('/api/') ? api(req) : web(req)) }
