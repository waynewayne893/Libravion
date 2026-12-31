// Run from apps/desktop. Write only to a new, isolated output directory.
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
createRequire(import.meta.url)('../scripts/viteWindowsGuard.cjs')
const { build } = await import('vite')
const outDir = resolve(process.argv[2])
mkdirSync(outDir)
await build({configLoader: 'native', logLevel: 'warn', build: {
  outDir, emptyOutDir: false, rollupOptions: { input: resolve('perf/stream-p0.html'),
    output: { format: 'iife', inlineDynamicImports: true } },
}})
// WKWebView blocks cross-origin module scripts on file: URLs. Use a single
// classic deferred bundle so the replay needs neither a server nor CORS changes.
const file = resolve(outDir, 'perf/stream-p0.html')
writeFileSync(file, readFileSync(file, 'utf8').replace('type="module"', 'defer').replaceAll(' crossorigin', ''))
