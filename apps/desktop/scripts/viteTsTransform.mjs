// Deterministic TypeScript/TSX transform for Vite without spawning esbuild.
// The repo already depends on TypeScript; using it in-process keeps `npm run build`
// and the component test harness reproducible in restricted sandboxes where Node
// child-process pipes are denied. Node_modules is never patched.
import ts from 'typescript'

export function typescriptTransform() {
  return {
    name: 'libravion-typescript-transform',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0]
      if (!/\.(ts|tsx)$/.test(file) || file.endsWith('.d.ts') || file.includes('/node_modules/')) return null
      const result = ts.transpileModule(code, {
        fileName: file,
        reportDiagnostics: false,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          moduleResolution: ts.ModuleResolutionKind.Bundler,
          jsx: ts.JsxEmit.ReactJSX,
          jsxImportSource: 'react',
          esModuleInterop: true,
          allowSyntheticDefaultImports: true,
          verbatimModuleSyntax: false,
          sourceMap: true,
          inlineSources: false,
        },
      })
      return {
        code: result.outputText,
        map: result.sourceMapText ? JSON.parse(result.sourceMapText) : null,
      }
    },
  }
}

// In-process replacement for Vite's default process.env.NODE_ENV define (the
// Vite define plugin would otherwise call esbuild.transform, which spawns).
// The app source itself does not use process.env; only React's CJS branches do.
export function nodeEnvDefine(mode = 'production') {
  const literal = JSON.stringify(mode)
  const pattern = /(?:globalThis\.|global\.)?process\.env\.NODE_ENV\b/g
  return {
    name: 'libravion-node-env-define',
    enforce: 'pre',
    transform(code) {
      if (!code.includes('process.env.NODE_ENV')) return null
      return { code: code.replace(pattern, literal), map: null }
    },
  }
}
