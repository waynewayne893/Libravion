// Dev-only entry for the Alpha.2 UI harness. It mounts the real Desktop shell
// with the IPC layer stubbed by ./stub.js. Not referenced by index.html.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/styles.css'
import { Desktop } from '../src/Desktop'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Desktop />
  </StrictMode>
)