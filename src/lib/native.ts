import { Capacitor, registerPlugin } from '@capacitor/core'
import { db } from './db'

interface WarnoxNative {
  secureSet(o: { key: string; value: string }): Promise<void>
  secureGet(o: { key: string }): Promise<{ value: string | null }>
  secureRemove(o: { key: string }): Promise<void>
  bioStatus(): Promise<{ available: boolean; enrolled: boolean }>
  bioEnroll(o: { secret: string }): Promise<void>
  bioUnlock(): Promise<{ secret: string }>
  bioClear(): Promise<void>
  setSecureScreen(o: { on: boolean }): Promise<void>
  scan(): Promise<{ pages: string[] }>
  clearScan(): Promise<void>
}
const plugin = registerPlugin<WarnoxNative>('Warnox')
export const isNative = Capacitor.isNativePlatform()

/** Coffre matériel d'Android. Hors Android (développement seulement), repli sur la base locale. */
export const secure = {
  async set(key: string, value: string) {
    if (isNative) await plugin.secureSet({ key, value })
    else await db.meta.put({ k: 'dev:' + key, v: value })
  },
  async get(key: string): Promise<string | null> {
    if (isNative) return (await plugin.secureGet({ key })).value ?? null
    return (await db.meta.get('dev:' + key))?.v ?? null
  },
  async remove(key: string) {
    if (isNative) await plugin.secureRemove({ key })
    else await db.meta.delete('dev:' + key)
  },
}

export const bio = {
  status: async () => (isNative ? plugin.bioStatus() : { available: false, enrolled: false }),
  enroll: (secret: string) => plugin.bioEnroll({ secret }),
  unlock: async () => (await plugin.bioUnlock()).secret,
  clear: async () => {
    if (isNative) await plugin.bioClear()
  },
}

export function setSecureScreen(on: boolean) {
  if (isNative) void plugin.setSecureScreen({ on })
}

/** Scanner de documents Google. Renvoie null s'il est indisponible : l'app passe alors par l'appareil photo. */
export async function nativeScan(): Promise<Blob[] | null> {
  if (!isNative) return null
  try {
    const { pages } = await plugin.scan()
    const blobs: Blob[] = []
    for (const p of pages) blobs.push(await (await fetch(Capacitor.convertFileSrc(p))).blob())
    return blobs
  } catch (e: any) {
    if (e?.code === 'UNAVAILABLE') return null
    throw e
  } finally {
    void plugin.clearScan()
  }
}
