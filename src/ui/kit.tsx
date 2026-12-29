import { HugeiconsIcon } from '@hugeicons/react'
import {
  Add01Icon, ArrowLeft01Icon, ArrowRight01Icon, BookOpen01Icon, Bookmark01Icon, Camera01Icon, Cancel01Icon, CloudOffIcon, CloudSavingDone01Icon,
  CloudSyncIcon, CloudAlertIcon, CropIcon, Delete02Icon, EraserIcon, FileImportIcon, FingerPrintIcon, FolderLibraryIcon, FolderOpenIcon, HighlighterIcon, Home01Icon,
  InboxDownloadIcon, LeftToRightListBulletIcon, Notification02Icon, PencilEdit02Icon, QuillWrite01Icon, Rotate01Icon, ScanImageIcon, Search01Icon, Settings02Icon,
  SquareLock02Icon, Stamp02Icon, StickyNote02Icon, Tick02Icon, Undo02Icon,
} from '@hugeicons/core-free-icons'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'

const ICONS = {
  add: Add01Icon, back: ArrowLeft01Icon, next: ArrowRight01Icon, book: BookOpen01Icon, mark: Bookmark01Icon, camera: Camera01Icon, close: Cancel01Icon,
  cloudOff: CloudOffIcon, cloudOk: CloudSavingDone01Icon, cloudSync: CloudSyncIcon, cloudAlert: CloudAlertIcon, crop: CropIcon, bin: Delete02Icon, eraser: EraserIcon,
  import: FileImportIcon, finger: FingerPrintIcon, lib: FolderLibraryIcon, work: FolderOpenIcon, high: HighlighterIcon, home: Home01Icon, inbox: InboxDownloadIcon,
  list: LeftToRightListBulletIcon, bell: Notification02Icon, edit: PencilEdit02Icon, pen: QuillWrite01Icon, rotate: Rotate01Icon, scan: ScanImageIcon, search: Search01Icon,
  gear: Settings02Icon, lock: SquareLock02Icon, stamp: Stamp02Icon, note: StickyNote02Icon, ok: Tick02Icon, undo: Undo02Icon,
}
export type IconName = keyof typeof ICONS
export const Icon = ({ n, size = 22, fill }: { n: IconName; size?: number; fill?: boolean }) => (
  <HugeiconsIcon icon={ICONS[n]} size={size} strokeWidth={1.5} aria-hidden className={fill ? 'filled' : undefined} />
)

export const COLORS: [string, string][] = [
  ['#21392f', 'Vert'], ['#4b5f56', 'Sauge'], ['#39444a', 'Ardoise'], ['#2b3a52', 'Encre'], ['#55343c', 'Bordeaux'], ['#6b6256', 'Taupe'],
]
export const colorName = (c: string) => COLORS.find(([h]) => h === c)?.[1] ?? 'Autre'

// ── Bouton retour d'Android : le dernier élément ouvert le reçoit ──────────
const backs: (() => void)[] = []
export function useBack(fn: () => void, on = true) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    if (!on) return
    const f = () => ref.current()
    backs.push(f)
    return () => void backs.splice(backs.indexOf(f), 1)
  }, [on])
}
export const goBack = () => {
  const f = backs.at(-1)
  f?.()
  return !!f
}

// ── Navigation ─────────────────────────────────────────────────────────────
export type Route =
  | { n: 'home' } | { n: 'list'; kind: 'arrive' | 'encours' | 'traite' } | { n: 'public' } | { n: 'prive' } | { n: 'search' } | { n: 'trash' } | { n: 'settings' }
  | { n: 'doc'; id: string } | { n: 'edit'; id: string } | { n: 'book'; id: string; page?: number } | { n: 'add'; id?: string; start: 'scan' | 'import' }
export type Entry = Route & { key: number }
let nextKey = 1
let stack: Entry[] = [{ n: 'home', key: 0 }]
let leaving: Entry | null = null
let snap: { stack: Entry[]; leaving: Entry | null } = { stack, leaving }
const subs = new Set<() => void>()
const emit = () => {
  snap = { stack, leaving }
  subs.forEach((f) => f())
}
export const useNav = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => snap)
export const nav = {
  push(r: Route) {
    leaving = null
    stack = [...stack, { ...r, key: nextKey++ }]
    emit()
  },
  replace(r: Route) {
    leaving = null
    stack = [...stack.slice(0, -1), { ...r, key: nextKey++ }]
    emit()
  },
  back() {
    if (stack.length < 2) return
    const gone = stack.at(-1)!
    leaving = gone
    stack = stack.slice(0, -1)
    emit()
    setTimeout(() => {
      if (leaving === gone) {
        leaving = null
        emit()
      }
    }, 480)
  },
  tab(r: Route) {
    leaving = null
    stack = r.n === 'home' ? [stack[0]] : [stack[0], { ...r, key: nextKey++ }]
    emit()
  },
  reset() {
    leaving = null
    stack = [{ n: 'home', key: nextKey++ }]
    emit()
  },
}

// ── Messages ───────────────────────────────────────────────────────────────
let say: (m: string) => void = () => {}
export const toast = (m: string) => say(m)
/** Exécute une action et affiche l'erreur éventuelle en clair. */
export const attempt = async (p: Promise<unknown> | (() => Promise<unknown>)): Promise<boolean> => {
  try {
    await (typeof p === 'function' ? p() : p)
    return true
  } catch (e: any) {
    console.error(e)
    toast(e?.message || 'Une erreur est survenue.')
    return false
  }
}
export function Toasts() {
  const [m, set] = useState<{ t: string; k: number } | null>(null)
  useEffect(() => {
    say = (t) => set({ t, k: Date.now() })
  }, [])
  useEffect(() => {
    if (!m) return
    const t = setTimeout(() => set(null), 4200)
    return () => clearTimeout(t)
  }, [m])
  return <div role="status" className="toasts">{m?.t && <div key={m.k} className="toast">{m.t}</div>}</div>
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useBack(onClose)
  return (
    <div className="sheet" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  )
}
export function Top({ title, onBack, children }: { title: ReactNode; onBack?: () => void; children?: ReactNode }) {
  return (
    <header className="top">
      {onBack && <IconBtn n="back" label="Retour" onClick={onBack} />}
      <b>{title}</b>
      {children}
    </header>
  )
}
export const IconBtn = ({ n, label, onClick, on, disabled, fill }: { n: IconName; label: string; onClick: () => void; on?: boolean; disabled?: boolean; fill?: boolean }) => (
  <button type="button" className={'ic' + (on ? ' on' : '')} aria-label={label} aria-pressed={on} title={label} onClick={onClick} disabled={disabled}><Icon n={n} fill={fill} /></button>
)
export const Btn = ({ n, children, onClick, kind = '', disabled, type = 'button' }: { n?: IconName; children: ReactNode; onClick?: () => void; kind?: '' | 'p' | 'quiet' | 'danger'; disabled?: boolean; type?: 'button' | 'submit' }) => (
  <button type={type} className={'btn ' + kind} onClick={onClick} disabled={disabled}>{n && <Icon n={n} />}{children}</button>
)
export const Empty = ({ n, children }: { n: IconName; children: ReactNode }) => <div className="empty"><Icon n={n} size={36} /><p>{children}</p></div>

export const isoToday = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const fmtDay = (t: number) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })
export const fmtTime = (t: number) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
