import { App as Cap } from '@capacitor/app'
import { LocalNotifications } from '@capacitor/local-notifications'
import { useEffect, useState } from 'react'
import { getMeta } from '../lib/db'
import { isNative, secure, setSecureScreen } from '../lib/native'
import { start } from '../lib/store'
import { initSync, schedule } from '../lib/sync'
import { boot, isUnlocked, lock, onLockChange, type Stage } from '../lib/vault'
import { AddScreen, EditScreen } from './Add'
import { FirstPin, Reauth, Recovery, Welcome } from './Auth'
import { BookScreen } from './Book'
import { goBack, Icon, nav, Toasts, useNav, type Entry, type IconName, type Route } from './kit'
import { PinHost } from './Lock'
import { DocScreen, Home, Lists, Search, Settings, Space, Trash } from './Screens'

const back = () => {
  if (goBack()) return
  if (nowStack > 1) nav.back()
  else void Cap.minimizeApp()
}
let nowStack = 1

function useAutoLock() {
  useEffect(() => {
    let mins = 2
    let t: ReturnType<typeof setTimeout>
    const arm = () => {
      clearTimeout(t)
      if (isUnlocked()) t = setTimeout(lock, mins * 60_000)
    }
    const read = () => void getMeta<number>('autolock').then((m) => { mins = m ?? 2; arm() })
    const hide = () => { if (document.hidden) lock() }
    read()
    const evs = ['pointerdown', 'pointermove', 'keydown', 'scroll'] as const
    evs.forEach((e) => addEventListener(e, arm, { capture: true, passive: true }))
    addEventListener('autolock', read)
    document.addEventListener('visibilitychange', hide)
    const off = onLockChange(() => { setSecureScreen(isUnlocked()); arm() })
    return () => {
      clearTimeout(t)
      evs.forEach((e) => removeEventListener(e, arm, { capture: true }))
      removeEventListener('autolock', read)
      document.removeEventListener('visibilitychange', hide)
      off()
    }
  }, [])
}

export function App() {
  const [stage, setStage] = useState<Stage | 'load' | 'recovery' | 'broken'>('load')
  const [code, setCode] = useState('')
  useAutoLock()
  const ready = async () => { await start(); lock(); setStage('ready'); initOnce() }
  const go = (s: Stage) => (s === 'ready' ? void ready().catch((e) => { console.error(e); setStage('broken') }) : setStage(s))
  useEffect(() => {
    void (async () => {
      const s = await boot()
      const pending = await secure.get('recovery').catch(() => null)
      if (pending && s !== 'welcome') { setCode(pending); setStage('recovery') } else if (s === 'pin') setStage('reauth')
      else go(s)
    })().catch((e) => { console.error(e); setStage('broken') })
    const subs = isNative ? [
      Cap.addListener('backButton', back),
      Cap.addListener('pause', lock),
      Cap.addListener('resume', () => schedule(300)),
      LocalNotifications.addListener('localNotificationActionPerformed', (a) => { const id = a.notification.extra?.docId; if (id) nav.tab({ n: 'doc', id }) }),
    ] : []
    return () => subs.forEach((p) => void p.then((h) => h.remove()))
  }, []) // eslint-disable-line
  return (
    <div className="phone">
      {stage === 'load' && <div className="scr boot"><span className="spin" /></div>}
      {stage === 'broken' && <div className="scr boot"><p>WARNOX n’a pas pu ouvrir vos dossiers. Fermez l’application puis relancez-la.</p></div>}
      {stage === 'welcome' && <Welcome onCreated={(c) => { setCode(c); setStage('recovery') }} onLogged={() => setStage('pin')} />}
      {stage === 'recovery' && <Recovery code={code} onDone={() => { setCode(''); setStage(isUnlocked() ? 'pin' : 'reauth') }} />}
      {stage === 'reauth' && <Reauth onDone={() => setStage('pin')} />}
      {stage === 'pin' && <FirstPin onDone={() => void ready()} />}
      {stage === 'ready' && <Shell onWiped={() => { nav.reset(); setStage('welcome') }} />}
      <PinHost />
      <Toasts />
    </div>
  )
}
let inited = false
const initOnce = () => {
  if (inited) return schedule(300)
  inited = true
  initSync()
}

const TABS: [IconName, string, Route][] = [['home', 'Accueil', { n: 'home' }], ['lib', 'Publics', { n: 'public' }], ['lock', 'Privés', { n: 'prive' }], ['search', 'Recherche', { n: 'search' }]]
function Shell({ onWiped }: { onWiped: () => void }) {
  const { stack, leaving } = useNav()
  nowStack = stack.length
  const all = leaving ? [...stack, leaving] : stack
  return (
    <>
      {all.map((e, i) => {
        const top = i === stack.length - 1
        const tab = TABS.some(([, , r]) => r.n === e.n)
        return (
          <section key={e.key} className={'scr' + (i < stack.length - 1 ? ' turned' : '')} style={{ zIndex: 50 - i }} inert={!top}>
            <Screen e={e} onWiped={onWiped} />
            {tab && <nav className="nav" aria-label="Navigation">{TABS.map(([n, l, r]) => <button key={n} type="button" aria-current={e.n === r.n ? 'page' : undefined} onClick={() => e.n !== r.n && nav.tab(r)}><Icon n={n} />{l}</button>)}</nav>}
          </section>
        )
      })}
    </>
  )
}
function Screen({ e, onWiped }: { e: Entry; onWiped: () => void }) {
  const [, up] = useState(0)
  useEffect(() => onLockChange(() => up((x) => x + 1)), [])
  switch (e.n) {
    case 'home': return <Home />
    case 'list': return <Lists kind={e.kind} />
    case 'public': return <Space space="public" />
    case 'prive': return <Space space="prive" />
    case 'search': return <Search />
    case 'trash': return <Trash />
    case 'settings': return <Settings onWiped={onWiped} />
    case 'doc': return <DocScreen id={e.id} />
    case 'edit': return <EditScreen id={e.id} />
    case 'book': return <BookScreen id={e.id} page={e.page} />
    case 'add': return <AddScreen id={e.id} start={e.start} />
  }
}
