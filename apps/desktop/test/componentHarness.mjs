// Test-only harness: loads the actual TSX sources through Vite's SSR transform
// and renders them with React's test renderer. No browser DOM is required.
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
// Evaluates the narrow Windows 'net use' probe guard before Vite is imported,
// so Vite's static child_process binding sees the patched exec.
const require = createRequire(import.meta.url)
require('../scripts/viteWindowsGuard.cjs')
const { createServer } = await import('vite')
import { typescriptTransform } from '../scripts/viteTsTransform.mjs'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const desktopRoot = fileURLToPath(new URL('../', import.meta.url))
const desktopContinuityStub = fileURLToPath(new URL('./desktopContinuityStub.mjs', import.meta.url))
let serverPromise = null

export async function loadDesktopModule(path) {
  if (!serverPromise) {
    serverPromise = createServer({
      root: desktopRoot,
      configFile: false,
      logLevel: 'error',
      appType: 'custom',
      // One-shot SSR tests must not watch the Rust build directory or open an HMR socket.
      server: { middlewareMode: true, watch: null, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true },
      esbuild: false,
      plugins: [typescriptTransform(), {
        name: 'm5-i-fix-002-desktop-stub',
        enforce: 'pre',
        resolveId(source, importer) {
          if (source === './continuity' && importer && /[\\/]src[\\/]Desktop\.tsx$/.test(importer.split('?')[0]) && globalThis.__M5I_FIX_002_DESKTOP_STUB) {
            return desktopContinuityStub
          }
        },
      }],
    })
  }
  const server = await serverPromise
  return server.ssrLoadModule(path)
}

export async function closeComponentServer() {
  if (!serverPromise) return
  const server = await serverPromise
  serverPromise = null
  await server.close()
}

export function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (Array.isArray(node.children)) return node.children.map(textOf).join('')
  if (node.props && node.props.children !== undefined) return textOf(node.props.children)
  return ''
}

export function buttonByText(root, needle) {
  const buttons = root.findAll(node => node.type === 'button')
  const hits = buttons.filter(node => textOf(node).replace(/\s+/g, ' ').includes(needle))
  if (hits.length !== 1) {
    throw new Error(`expected one button containing ${JSON.stringify(needle)}, got ${hits.length}`)
  }
  return hits[0]
}

export { React, TestRenderer, act }
