// Dev-only entry for the Alpha.2 UI harness. It mounts the real Desktop shell
// with the IPC layer stubbed by ./stub.js. Not referenced by index.html.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import '../src/design-tokens.css'
import '../src/styles.css'
// Same global sheets in the same order as src/main.tsx, the shipped entry.
import '../src/alpha2-narrow-window.css'
import '../src/workbench.css'
import '../src/patterns.css'
import { Desktop } from '../src/Desktop'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Desktop />
  </StrictMode>
)