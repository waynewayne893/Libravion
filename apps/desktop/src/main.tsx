import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { createMockProvider } from './mock'
import './styles.css'

// Web composition root. Native APIs and window permissions stay outside React.
const provider = createMockProvider()
createRoot(document.getElementById('root')!).render(
  <StrictMode><App provider={provider} /></StrictMode>
)
