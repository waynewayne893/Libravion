import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { isTauri } from '@tauri-apps/api/core'
import './design-tokens.css'
import './styles.css'
import './alpha2-narrow-window.css'
import { Desktop } from './Desktop'
import { App } from './App'
import { createMockProvider } from './mock'

const embedded = isTauri() || location.hostname === 'tauri.localhost'
createRoot(document.getElementById('root')!).render(
  <StrictMode>{embedded ? <Desktop/> : <App provider={createMockProvider()}/>}</StrictMode>
)
