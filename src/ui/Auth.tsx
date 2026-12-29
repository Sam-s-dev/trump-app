import { useState } from 'react'
import img from '../assets/connexion.jpg'
import { secure } from '../lib/native'
import { changePassword, hasServer, login } from '../lib/sync'
import { createAccount, verifyIdentity } from '../lib/vault'
import { attempt, Btn, toast } from './kit'
import { ChoosePin } from './Lock'

const MIN = 10
export function Welcome({ onCreated, onLogged }: { onCreated: (code: string) => void; onLogged: () => void }) {
  // Le compte unique est créé d'avance en ligne (server/scripts/compte.ts). Sans serveur configuré, il l'est sur l'appareil.
  const [mode, setMode] = useState<'login' | 'rec' | 'create'>(hasServer ? 'login' : 'create')
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [rec, setRec] = useState('')
  const [busy, setBusy] = useState(false)
  const isNew = mode !== 'login'
  const go = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return toast('Vérifiez l’adresse e-mail.')
    if (isNew && pw.length < MIN) return toast(`Le mot de passe doit avoir au moins ${MIN} caractères.`)
    toast('')
    setBusy(true)
    await attempt(async () => {
      if (mode === 'create') {
        const code = await createAccount(email, pw)
        await secure.set('recovery', code)
        onCreated(code)
      } else {
        await login(email, mode === 'login' ? pw : rec, mode === 'login' ? 'pw' : 'rec')
        if (mode === 'rec') await changePassword(rec, 'rec', pw)
        onLogged()
      }
    })
    setBusy(false)
  }
  return (
    <div className="scr auth">
      <img src={img} alt="" className="loginimg" />
      <form onSubmit={(e) => { e.preventDefault(); void go() }}>
        <h1>WARNOX</h1>
        {mode !== 'rec' && <p className="pitch">Scannez, traitez et classez vos dossiers, puis relisez-les page après page, comme un livre. Vos documents sont chiffrés, sauvegardés et toujours à portée de main, même sans réseau.</p>}
        <p className="soft">{mode === 'create' ? 'Créez votre compte. Il protège vos dossiers et permet de les retrouver sur un autre téléphone.' : mode === 'rec' ? 'Entrez votre clé de secours et choisissez un nouveau mot de passe.' : 'Connectez-vous pour retrouver vos dossiers.'}</p>
        <label>Adresse e-mail<input type="email" autoComplete="username" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        {mode === 'rec' && <label>Clé de secours<input autoComplete="off" autoCapitalize="characters" value={rec} onChange={(e) => setRec(e.target.value)} required /></label>}
        <label>{mode === 'rec' ? 'Nouveau mot de passe' : 'Mot de passe'}
          <input type="password" autoComplete={isNew ? 'new-password' : 'current-password'} value={pw} onChange={(e) => setPw(e.target.value)} required />
          {isNew && <small>Au moins {MIN} caractères.</small>}
        </label>
        <Btn type="submit" kind="p" disabled={busy}>{busy ? 'Un instant…' : mode === 'create' ? 'Créer mon compte' : 'Se connecter'}</Btn>
        {hasServer && <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'rec' : 'login')}>{mode === 'login' ? 'Mot de passe oublié ?' : 'Revenir à la connexion'}</button>}
      </form>
    </div>
  )
}
export function Recovery({ code, onDone }: { code: string; onDone: () => void }) {
  const [ok, set] = useState(false)
  return (
    <div className="scr"><div className="main onb">
      <h1>Votre clé de secours</h1>
      <p>Notez-la sur papier et gardez-la en lieu sûr. Elle remplace le mot de passe si vous l’oubliez.</p>
      <p className="code">{code}</p>
      <p className="soft">Sans mot de passe ni clé de secours, personne ne pourra ouvrir vos dossiers sur un nouveau téléphone, pas même nous.</p>
      <label className="check"><input type="checkbox" checked={ok} onChange={(e) => set(e.target.checked)} />J’ai noté ma clé de secours</label>
      <Btn kind="p" disabled={!ok} onClick={() => { void secure.remove('recovery'); onDone() }}>Continuer</Btn>
    </div></div>
  )
}
export const FirstPin = ({ onDone }: { onDone: () => void }) => (
  <div className="scr"><div className="main onb"><h1>Votre code secret</h1><p className="soft">Il ouvre les dossiers privés.</p><ChoosePin onDone={onDone} /></div></div>
)
/** Les clés du téléphone ont disparu (restauration du système, par exemple) : le mot de passe les rétablit. */
export function Reauth({ onDone }: { onDone: () => void }) {
  const [pw, set] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="scr auth"><img src={img} alt="" className="loginimg" />
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); if (await attempt(verifyIdentity(pw, 'pw'))) onDone(); setBusy(false) }}>
        <h1>Bon retour</h1><p className="soft">Entrez votre mot de passe pour rouvrir vos dossiers sur ce téléphone.</p>
        <label>Mot de passe<input type="password" autoComplete="current-password" value={pw} onChange={(e) => set(e.target.value)} /></label>
        <Btn type="submit" kind="p" disabled={!pw || busy}>{busy ? 'Un instant…' : 'Ouvrir'}</Btn>
      </form>
    </div>
  )
}
