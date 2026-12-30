import { defineConfig } from 'vite'
import { typescriptTransform, nodeEnvDefine } from './scripts/viteTsTransform.mjs'

// KaTeX 的样式表为每个字形引用 woff2、woff、ttf 三种格式。离线应用只需要
// woff2，另外两种会白白进包（实测多出约 876KB）。读取样式表时把它们去掉，
// 构建结果里应当一个 woff 或 ttf 都没有。
function katexWoff2Only() {
  return {
    name: 'katex-woff2-only',
    // 必须在 Vite 解析 url() 之前动手，否则那两种格式已经被登记成资源。
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      if (!id.includes('katex') || !id.endsWith('.css')) return null
      const next = code.replace(/,url\([^)]*\.woff\) format\("woff"\),url\([^)]*\.ttf\) format\("truetype"\)/g, '')
      return next === code ? null : { code: next, map: null }
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [nodeEnvDefine('production'), typescriptTransform(), katexWoff2Only()],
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
