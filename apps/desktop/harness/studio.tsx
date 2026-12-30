// Dev-only entry for the workspace interaction harness. It mounts the real
// Studio surface on stubbed IPC. Not referenced by index.html.
import { createRoot } from 'react-dom/client'
import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/alpha2-narrow-window.css'
import '../src/workbench.css'
import '../src/patterns.css'
import Studio from '../src/studio/Studio'

const field = () => document.getElementById('draft') as HTMLTextAreaElement | null

// The draft of the harness is a plain field, so the reference can be read
// back from the page.
const append = (text: string) => {
  const target = field()
  if (!target) return false
  if (target.value.length + text.length > 10000) return false
  target.value += text
  return true
}

document.getElementById('external')?.addEventListener('click', () => {
  const studio = (window as unknown as { __studio: { externalChange: () => void } }).__studio
  studio.externalChange()
})

createRoot(document.getElementById('root')!).render(
  <Studio project={1} projectName="临时项目" append={append} workflow={() => {}} resources={() => {}} />,
)
