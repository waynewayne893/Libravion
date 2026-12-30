import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { isTauri } from '@tauri-apps/api/core'
import 'katex/dist/katex.min.css'
import './design-tokens.css'
import './styles.css'
import './alpha2-narrow-window.css'
import { PreferencesWindow } from './PreferencesWindow'
import { Desktop } from './Desktop'
import './workbench.css'
import './patterns.css'

const embedded = isTauri() || location.hostname === 'tauri.localhost'
const preferences = embedded && (window as Window & { __LIBRAVION_SETTINGS__?: boolean }).__LIBRAVION_SETTINGS__ === true
createRoot(document.getElementById('root')!).render(
  <StrictMode>{preferences ? <PreferencesWindow/> : embedded ? <Desktop/> : <main role="status">请在 Libravion 桌面应用中打开工作台。</main>}</StrictMode>
)
