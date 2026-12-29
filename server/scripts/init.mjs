// Crée les tables dans Neon. Sans danger si on le relance.
import { readFileSync } from 'node:fs'
import pg from 'pg'
const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
await c.connect()
await c.query(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
const { rows } = await c.query("select table_name from information_schema.tables where table_schema = 'public' order by 1")
console.log('Tables :', rows.map((r) => r.table_name).join(', '))
await c.end()
