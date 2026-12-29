// Sert l'application installable (PWA) depuis la même adresse que l'API.
export type WebFiles = Record<string, { type: string; gz: string }>

export function makeWeb(files: WebFiles, connect = 'https://*.neon.tech') {
  const cache = new Map<string, Uint8Array<ArrayBuffer>>()
  const csp = `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data: blob:; img-src 'self' data: blob:; connect-src 'self' ${connect}; worker-src 'self' blob:; manifest-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`
  return (req: Request): Response => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response(null, { status: 405 })
    let path = decodeURIComponent(new URL(req.url).pathname)
    if (path === '/' || !path.split('/').pop()!.includes('.')) path = '/index.html'
    const f = Object.hasOwn(files, path) ? files[path] : undefined
    if (!f) return new Response('Introuvable', { status: 404 })
    let body = cache.get(path)
    if (!body) cache.set(path, (body = new Uint8Array(Buffer.from(f.gz, 'base64'))))
    return new Response(req.method === 'HEAD' ? null : body, {
      headers: {
        'content-type': f.type, 'content-encoding': 'gzip', 'content-security-policy': csp,
        'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'strict-transport-security': 'max-age=31536000',
      },
    })
  }
}
