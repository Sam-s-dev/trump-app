import { AwsClient } from 'aws4fetch'
import type { Storage } from './app.js'

/** Stockage objet compatible S3 (Neon Object Storage), adressage par chemin. */
export function s3(o: { endpoint: string; region: string; bucket: string; id: string; secret: string }): Storage {
  const aws = new AwsClient({ accessKeyId: o.id, secretAccessKey: o.secret, service: 's3', region: o.region })
  const url = (key: string) => `${o.endpoint.replace(/\/$/, '')}/${o.bucket}/${key}`
  return {
    async presign(method, key, size) {
      const u = new URL(url(key))
      u.searchParams.set('X-Amz-Expires', '900')
      // La taille annoncée est signée : on ne peut pas envoyer un fichier plus gros que prévu.
      const headers = size ? { 'content-length': String(size) } : undefined
      return (await aws.sign(u.toString(), { method, headers, aws: { signQuery: true, allHeaders: true } })).url
    },
    async size(key) {
      const r = await aws.fetch(url(key), { method: 'HEAD' })
      if (r.status === 404) return null
      if (!r.ok) throw new Error(`stockage HEAD ${r.status}`)
      return Number(r.headers.get('content-length'))
    },
    async remove(key) {
      const r = await aws.fetch(url(key), { method: 'DELETE' })
      if (!r.ok && r.status !== 404) throw new Error(`stockage DELETE ${r.status}`)
    },
  }
}
