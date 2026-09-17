import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import ts from 'typescript'

const root = new URL('../../', import.meta.url)

// 复用仓内 TypeScript；补齐 @/ 与 extensionless .ts，兼容现有 parameter properties。
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react' || specifier.startsWith('react/') || specifier.includes('/components/')) {
      throw new Error(`Headless flow cannot import UI: ${specifier}`)
    }
    const local = specifier.startsWith('@/')
      ? new URL(specifier.slice(2), root)
      : specifier.startsWith('.') && context.parentURL?.startsWith(root.href) && !context.parentURL.includes('/node_modules/')
        ? new URL(specifier, context.parentURL) : null
    if (local && !local.pathname.slice(local.pathname.lastIndexOf('/') + 1).includes('.')) {
      const ts = URL.parse(`${local.href}.ts`)
      if (existsSync(ts)) return { url: ts.href, shortCircuit: true }
    }
    return nextResolve(local?.href ?? specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.startsWith(root.href) && !url.includes('/node_modules/') && url.endsWith('.ts')) {
      return {
        format: 'module', shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
          fileName: url,
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
        }).outputText,
      }
    }
    return nextLoad(url, context)
  },
})
