// Run from apps/desktop. Write only to a new, isolated output directory.
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
createRequire(import.meta.url)('../scripts/viteWindowsGuard.cjs')
const { build } = await import('vite')
const outDir = resolve(process.argv[2])
mkdirSync(outDir)
await build({configLoader: 'native', logLevel: 'warn', build: {
  outDir, emptyOutDir: false, rollupOptions: { input: resolve('perf/stream-p0.html') },
}})
