import Dexie, { type Table } from 'dexie'
import type { Bytes } from './crypto'

/** Tout ce qui est écrit ici est déjà chiffré, sauf les identifiants techniques. */
export interface DocRow {
  id: string
  head: Bytes
  dek: Bytes
  body: Bytes
  rev: number
  dirty: 0 | 1
  gone: 0 | 1
}
export interface FileRow {
  id: string
  docId: string
  size: number
  up: 0 | 1
  data: Bytes | null // null : présent en ligne, pas encore téléchargé
}

class Db extends Dexie {
  docs!: Table<DocRow, string>
  files!: Table<FileRow, string>
  meta!: Table<{ k: string; v: any }, string>
  constructor() {
    super('warnox')
    this.version(1).stores({ docs: 'id, dirty', files: 'id, docId, up', meta: 'k' })
  }
}
export const db = new Db()

export const getMeta = async <T>(k: string): Promise<T | undefined> => (await db.meta.get(k))?.v
export const setMeta = (k: string, v: unknown) => db.meta.put({ k, v })
