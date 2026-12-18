import { defineConfig } from 'vite'
import { typescriptTransform, nodeEnvDefine } from './scripts/viteTsTransform.mjs'

export default defineConfig({
  base: './',
  plugins: [nodeEnvDefine('production'), typescriptTransform()],
  // No esbuild child process: the in-repo TypeScript transform handles TS/TSX,
  // the in-repo node-env plugin replaces process.env.NODE_ENV, and minification
  // is intentionally disabled so the standard build is clean and reproducible
  // with the locked dependencies alone. keepProcessEnv stops Vite's define
  // plugin from invoking esbuild for its default process.env replacements.
  esbuild: false,
  environments: { client: { keepProcessEnv: true } },
  build: { minify: false, cssMinify: false },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
})
