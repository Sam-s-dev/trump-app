// Crée le compte unique du client. Rien n'est écrit dans le code : le mot de passe est lu dans l'environnement.
//   WARNOX_API=https://... WARNOX_EMAIL=... WARNOX_PASSWORD=... node --env-file=.env scripts/compte.ts
import { b64, fromPassword, fromRecovery, newRecoveryCode, random, seal, type Bytes } from '../../src/lib/crypto.ts'

const env = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`Variable manquante : ${k}`); return v }
const password = env('WARNOX_PASSWORD')
if (password.length < 10) throw new Error('Mot de passe : au moins 10 caractères.')
const salt = random(16), mk = random(32), pk = random(32), code = newRecoveryCode()
const [pw, rec] = await Promise.all([fromPassword(password, salt), fromRecovery(code)])
const wrap = async (k: CryptoKey, r: Bytes) => b64(await seal(k, r))
const res = await fetch(env('WARNOX_API').replace(/\/$/, '') + '/api/rpc', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    op: 'register', setup: env('APP_SECRET'), email: env('WARNOX_EMAIL'), salt: b64(salt), auth: pw.auth, recAuth: rec.auth,
    keys: { mkPw: await wrap(pw.key, mk), pkPw: await wrap(pw.key, pk), mkRec: await wrap(rec.key, mk), pkRec: await wrap(rec.key, pk) },
  }),
})
const j: any = await res.json()
if (!res.ok) throw new Error(j.message)
console.log(`Compte créé. Clé de secours à remettre au client : ${code}`)
