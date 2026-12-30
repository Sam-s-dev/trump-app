import { LocalNotifications } from '@capacitor/local-notifications'
import { isNative } from './native'
import type { Doc } from './store'

const idOf = (id: string) => parseInt(id.replace(/-/g, '').slice(0, 7), 16)

export async function askReminderPermission(): Promise<boolean> {
  if (!isNative) return true
  return (await LocalNotifications.requestPermissions()).display === 'granted'
}

/** Aligne la notification sur l'état du dossier. Un dossier privé n'affiche jamais son titre. */
export function syncReminder(d: Doc): Promise<void> {
  // L'un après l'autre : une ancienne programmation ne doit pas passer après une annulation.
  return (queue = queue.then(() => apply(d)))
}

let queue: Promise<void> = Promise.resolve()

async function apply(d: Doc) {
  if (!isNative) return
  try {
    await LocalNotifications.cancel({ notifications: [{ id: idOf(d.id) }] })
    if (!d.remindAt || d.deletedAt || d.remindAt <= Date.now()) return
    const hidden = d.space === 'prive' || !d.body
    await LocalNotifications.schedule({
      notifications: [{
        id: idOf(d.id),
        title: hidden ? 'Rappel WARNOX' : `Rappel : ${d.body!.title}`,
        body: hidden ? 'Un dossier privé vous attend.' : d.num,
        schedule: { at: new Date(d.remindAt), allowWhileIdle: true },
        extra: { docId: d.id },
      }],
    })
  } catch (e) {
    console.error('rappel', e)
  }
}
