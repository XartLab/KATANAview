// SPDX-License-Identifier: AGPL-3.0-only
// 组件名、样式类名 → 代码在哪个仓库哪个文件；还有「谁引用了谁」，给「改了这些文件要查哪些面板」用。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'

const SKIP = /(^|\/)(node_modules|dist|e2e|bench|target)(\/|$)|\.(test|spec)\.tsx?$|\.d\.ts$/
const COMPONENT = /(?:^|\n)(?:export )?(?:default )?(?:function|const|class) ([A-Z][A-Za-z0-9]+)/g
const IMPORT = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g

function walk(root, dir, out = []) {
  if (!existsSync(join(root, dir))) return out
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (SKIP.test(path)) continue
    if (entry.isDirectory()) walk(root, path, out)
    else if (/\.(tsx?|css)$/.test(entry.name)) out.push(path)
  }
  return out
}

/** 组件库的声明文件 lib/x/y.d.ts 对应 KatanaUI 仓库的 packages/react/src/x/y.tsx。 */
function libraryComponents(root) {
  const lib = join(root, 'node_modules/@katana-ui/react/lib')
  const found = new Map()
  if (!existsSync(lib)) return found
  for (const file of readdirSync(lib, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.d.ts')) continue
    for (const [, name] of readFileSync(join(lib, file), 'utf8').matchAll(
      /(?:^|\n)(?:export )?declare (?:function|const) ([A-Z][A-Za-z0-9]+)/g,
    ))
      if (!found.has(name))
        found.set(name, `packages/react/src/${file.replaceAll('\\', '/').replace(/\.d\.ts$/, '.tsx')}`)
  }
  return found
}

const stripCssComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** 设计令牌（--xxx）定义在哪个仓库的哪个 CSS 文件里：优先认应用内覆盖定义，再回退到组件库 @katana-ui/tokens；剥离块注释避免误匹配。 */
export function tokenDefinitions(root, files) {
  const tokens = new Map()
  const cssFiles = [...files.entries()]
    .filter(([file]) => file.endsWith('.css'))
    .sort(([a], [b]) => {
      const pa = a.startsWith('src/styles/') ? 0 : 1
      const pb = b.startsWith('src/styles/') ? 0 : 1
      return pa - pb || (a < b ? -1 : a > b ? 1 : 0)
    })
  for (const [file, text] of cssFiles) {
    for (const [, name] of stripCssComments(text).matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g))
      if (!tokens.has(name)) tokens.set(name, { repo: 'KATANAview', file })
  }
  const libTokens = join(root, 'node_modules/@katana-ui/tokens/src/tokens.css')
  if (existsSync(libTokens)) {
    const css = stripCssComments(readFileSync(libTokens, 'utf8'))
    for (const [, name] of css.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g))
      if (!tokens.has(name)) tokens.set(name, { repo: 'KatanaUI', file: 'packages/tokens/src/tokens.css' })
  }
  return tokens
}

export function buildSourceIndex(root) {
  const files = new Map(
    ['src', ...readdirSync(join(root, 'packages')).map((name) => `packages/${name}/src`)]
      .flatMap((dir) => walk(root, dir))
      .map((file) => [file, readFileSync(join(root, file), 'utf8')]),
  )
  const components = new Map()
  const defines = new Map()
  const classes = new Map()
  for (const [file, text] of files) {
    if (file.endsWith('.tsx')) {
      const names = [...text.matchAll(COMPONENT)].map((m) => m[1])
      defines.set(file, names)
      for (const name of names) if (!components.has(name)) components.set(name, file)
    }
    if (file.endsWith('.css'))
      for (const [, name] of text.matchAll(/\.(kc-[a-z0-9-]+)/g)) if (!classes.has(name)) classes.set(name, file)
  }
  return {
    root,
    files,
    components,
    defines,
    classes,
    library: libraryComponents(root),
    tokens: tokenDefinitions(root, files),
  }
}

/** 每个文件被哪些文件引用。@katanaview/x 指到 packages/x/src 的同名出口。 */
export function buildImporters({ files }) {
  const importers = new Map()
  const pick = (base) =>
    [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((path) => files.has(path))
  for (const [file, text] of files) {
    if (file.endsWith('.css')) continue
    for (const [, spec] of text.matchAll(IMPORT)) {
      let target
      if (spec.startsWith('.')) target = pick(posix.join(dirname(file).replaceAll('\\', '/'), spec))
      else if (spec.startsWith('@katanaview/')) {
        const [, name, ...rest] = spec.split('/')
        target = pick(`packages/${name}/src/${rest.join('/') || 'index'}`)
      }
      if (!target) continue
      if (!importers.has(target)) importers.set(target, new Set())
      importers.get(target).add(file)
    }
  }
  return importers
}
