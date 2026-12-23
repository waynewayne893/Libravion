import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { isTauri } from '@tauri-apps/api/core'
import './design-tokens.css'
import './styles.css'
import './alpha2-narrow-window.css'
import { MacChat } from './MacChat'
import { Desktop } from './Desktop'
import { App } from './App'
import { createMockProvider } from './mock'

const macChat = location.protocol === 'tauri:' && location.hostname === 'localhost'
const embedded = isTauri() || location.hostname === 'tauri.localhost'
createRoot(document.getElementById('root')!).render(
  <StrictMode>{macChat ? <MacChat/> : embedded ? <Desktop/> : <App provider={createMockProvider()}/>}</StrictMode>
)
