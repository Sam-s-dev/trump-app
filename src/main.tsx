import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/source-serif-4/wght.css'
import './style.css'
import { isNative } from './lib/native'
import { App } from './ui/App'

if (!isNative && import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js').catch((e) => console.error('hors ligne', e))
void navigator.storage?.persist?.()
createRoot(document.getElementById('root')!).render(<App />)
