import { useEffect, useRef, useState } from 'react'
import priveImg from '../assets/prive.jpg'
import { bio } from '../lib/native'
import { setPin, unlockWithBio, unlockWithPin, verifyIdentity, waitSeconds } from '../lib/vault'
import { attempt, Btn, Icon, Sheet, toast, useBack } from './kit'

const LEN = 6
function Pad({ value, onKey, onBio, off }: { value: string; onKey: (v: string) => void; onBio?: () => void; off?: boolean }) {
  const hit = (d: string) => value.length < LEN && onKey(value + d)
  return (
    <>
      <div className="dots" aria-label={`${value.length} chiffres sur ${LEN}`}>{Array.from({ length: LEN }, (_, i) => <i key={i} className={i < value.length ? 'on' : ''} />)}</div>
      <div className="pad">
        {[...'123456789'].map((d) => <button key={d} type="button" disabled={off} onClick={() => hit(d)}>{d}</button>)}
        {onBio ? <button type="button" aria-label="Utiliser l’empreinte" onClick={onBio}><Icon n="finger" size={28} /></button> : <span />}
        <button type="button" disabled={off} onClick={() => hit('0')}>0</button>
        <button type="button" aria-label="Effacer" disabled={off} onClick={() => onKey(value.slice(0, -1))}><Icon n="back" /></button>
      </div>
    </>
  )
}

/** Demande le code. `strict` : l'empreinte n'est pas acceptée. */
function Ask({ title, text, strict, image, onDone }: { title: string; text?: string; strict?: boolean; image?: boolean; onDone?: () => void }) {
  const [v, set] = useState('')
  const [err, setErr] = useState('')
  const [shake, setShake] = useState(0)
  const [wait, setWait] = useState(0)
  const [busy, setBusy] = useState(false)
  const [canBio, setCanBio] = useState(false)
  const [forgot, setForgot] = useState(false)
  useEffect(() => {
    const tick = () => void waitSeconds().then(setWait)
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [])
  const done = useRef(onDone)
  done.current = onDone
  const tryBio = async () => {
    try {
      await unlockWithBio()
      done.current?.()
    } catch (e: any) {
      if (e?.code === 'INVALIDATED') { setCanBio(false); setErr('Les empreintes du téléphone ont changé. Entrez votre code.') }
    }
  }
  useEffect(() => {
    if (!strict) void bio.status().then((s) => { if (s.available && s.enrolled) { setCanBio(true); void tryBio() } }).catch(() => {})
  }, []) // eslint-disable-line
  const key = async (n: string) => {
    if (busy) return
    set(n)
    setErr('')
    if (n.length < LEN) return
    setBusy(true)
    try {
      await unlockWithPin(n)
      done.current?.()
    } catch (e: any) {
      setErr(e.message)
      setShake((x) => x + 1)
      set('')
      setWait(await waitSeconds())
    }
    setBusy(false)
  }
  const mm = wait >= 60 ? `${Math.floor(wait / 60)} min ${String(wait % 60).padStart(2, '0')} s` : `${wait} s`
  return (
    <div className="ask">
      {image && <img src={priveImg} alt="" className="priveimg" />}
      <h2>{title}</h2>
      <p key={shake} className={'msg' + (err ? ' err' : '')} role="status">{wait > 0 ? `Trop d’erreurs. Réessayez dans ${mm}.` : busy ? 'Vérification…' : err || text || 'Entrez votre code secret.'}</p>
      <Pad value={v} onKey={key} off={wait > 0 || busy} onBio={canBio && !strict ? tryBio : undefined} />
      <button type="button" className="link" onClick={() => setForgot(true)}>Code oublié ?</button>
      {forgot && <Forgot onClose={() => setForgot(false)} onDone={() => { setForgot(false); done.current?.() }} />}
    </div>
  )
}
/** Porte de l'espace privé. */
export const Locked = () => <div className="main lockmain"><Ask image title="Dossiers privés" /></div>

function Forgot({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState<'pw' | 'rec'>('pw')
  const [s, set] = useState('')
  const [busy, setBusy] = useState(false)
  const [ok, setOk] = useState(false)
  const go = async () => {
    setBusy(true)
    if (await attempt(verifyIdentity(s, kind))) setOk(true)
    setBusy(false)
  }
  if (ok) return <Sheet title="Nouveau code secret" onClose={onDone}><ChoosePin onDone={() => { toast('Code secret changé.'); onDone() }} /></Sheet>
  return (
    <Sheet title="Code oublié" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void go() }}>
        <p className="soft">Prouvez que c’est bien vous, puis choisissez un nouveau code.</p>
        <label>{kind === 'pw' ? 'Mot de passe du compte' : 'Clé de secours'}
          <input key={kind} type={kind === 'pw' ? 'password' : 'text'} autoComplete="off" autoCapitalize="characters" value={s} onChange={(e) => set(e.target.value)} />
        </label>
        <Btn type="submit" kind="p" disabled={!s || busy}>{busy ? 'Vérification…' : 'Continuer'}</Btn>
        <button type="button" className="link" onClick={() => { setKind(kind === 'pw' ? 'rec' : 'pw'); set('') }}>{kind === 'pw' ? 'Utiliser la clé de secours' : 'Utiliser le mot de passe'}</button>
      </form>
    </Sheet>
  )
}

export function ChoosePin({ onDone }: { onDone: () => void }) {
  const [first, setFirst] = useState<string | null>(null)
  const [v, set] = useState('')
  const [err, setErr] = useState('')
  const key = async (n: string) => {
    set(n)
    setErr('')
    if (n.length < LEN) return
    if (first === null) {
      if (/^(\d)\1+$/.test(n) || '01234567890'.includes(n) || '09876543210'.includes(n)) setErr('Ce code est trop facile à deviner.')
      else setFirst(n)
      setTimeout(() => set(''), 120)
    } else if (n !== first) {
      setErr('Les deux codes sont différents. Recommencez.')
      setFirst(null)
      set('')
    } else if (await attempt(setPin(n))) onDone()
    else { set(''); setFirst(null) }
  }
  return (
    <div className="ask">
      <p className={'msg' + (err ? ' err' : '')} role="status">{err || (first === null ? 'Choisissez 6 chiffres.' : 'Entrez le même code une deuxième fois.')}</p>
      <Pad value={v} onKey={key} />
    </div>
  )
}

// ── Demande du code depuis n'importe quel écran ────────────────────────────
interface Req { title: string; text?: string; strict?: boolean; done: (ok: boolean) => void }
let open: (r: Req) => void = () => {}
export const askPin = (title: string, text?: string, strict = false) => new Promise<boolean>((done) => open({ title, text, strict, done }))
export function PinHost() {
  const [r, set] = useState<Req | null>(null)
  useEffect(() => { open = set }, [])
  const end = (ok: boolean) => { r?.done(ok); set(null) }
  useBack(() => end(false), !!r)
  if (!r) return null
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={r.title}>
      <header className="top"><button type="button" className="ic" aria-label="Annuler" onClick={() => end(false)}><Icon n="close" /></button></header>
      <div className="main lockmain"><Ask image title={r.title} text={r.text} strict={r.strict} onDone={() => end(true)} /></div>
    </div>
  )
}
