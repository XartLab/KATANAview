// SPDX-License-Identifier: AGPL-3.0-only
// 从代码生成 design-pipeline 的设计系统包 packages/ui/design-system/（`pnpm --filter @katanaview/ui ds:build`）。
// 包里的文件都不手写，跟代码不会有两份：
//   tokens.json          ← design/tokens.json（ds-tokens.mjs：只留 Console 与 Graphite，补 contrast，过不了线的把比值写进 usage）
//   README.md            ← ds/guidelines.md（手写的三节规则，原样复制，去掉开头的出处注释）
//   components/bundle.css ← src/tokens/tokens.css 加上 Tailwind 编出来的 ui.css（预览与产品共用的同一份样式）
//   components/<Comp>/   ← ds/specs.tsx 的说明（README.md）与 react-dom/server 渲染出的静态预览（preview.html）
// 格式见 design-pipeline `skill/references/design-system-package.md`（2026-11-14 读，0.15.0-beta.1）。
// 用法：node packages/ui/scripts/ds-build.mjs            重新生成
//       node packages/ui/scripts/ds-build.mjs --check    只比对：生成的与已提交的不一样就退出 1（pnpm lint:ds 先跑它）
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { build, createServer } from 'vite-plus'
import { renderCover } from './ds-cover.mjs'
import { declaredVars, hoistRawColours, referencedVars, runtimeVarsBlock } from './ds-css.mjs'
import { buildDesignSystemTokens } from './ds-tokens.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = resolve(here, '..')
const repo = resolve(pkg, '../..')
const target = join(pkg, 'design-system')

const SPDX = 'SPDX-License-Identifier: AGPL-3.0-only'
const json = (value) => `${JSON.stringify(value, null, 2)}\n`

/** Tailwind 编出 ui.css：不压缩（包里的文件要能读、能 diff），不写盘。 */
async function compileUiCss() {
  const result = await build({
    root: pkg,
    configFile: false,
    logLevel: 'silent',
    plugins: [tailwindcss()],
    build: {
      write: false,
      cssMinify: false,
      rollupOptions: { input: join(pkg, 'src/ui.css') },
    },
  })
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output)
  const css = outputs.find((o) => o.type === 'asset' && o.fileName.endsWith('.css'))
  if (!css) throw new Error('ds-build：Tailwind 没有编出 CSS')
  return String(css.source)
}

/** 载入 ds/specs.tsx（TSX、不带扩展名的引入，交给 vite 的 SSR 载入）。 */
async function loadSpecs() {
  const server = await createServer({
    root: repo,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true },
    plugins: [react()],
  })
  try {
    return await server.ssrLoadModule('/packages/ui/ds/specs.tsx')
  } finally {
    await server.close()
  }
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const list = (items) => items.map((item) => `- ${item}`).join('\n')

function componentReadme(spec) {
  return `# ${spec.name}

${spec.summary}

## Provide

${spec.provide}

## Use

${spec.use}

## States

${list(spec.states)}

## Don't

${list(spec.dont)}
`
}

export async function generate() {
  const source = JSON.parse(readFileSync(join(repo, 'design/tokens.json'), 'utf8'))
  const files = new Map()
  files.set('tokens.json', json(buildDesignSystemTokens(source)))

  const guidelines = readFileSync(join(pkg, 'ds/guidelines.md'), 'utf8').replace(/^<!--[\s\S]*?-->\n/, '')
  files.set('README.md', guidelines)

  const tokensCss = readFileSync(join(pkg, 'src/tokens/tokens.css'), 'utf8')
  const { css: uiCss, hoisted } = hoistRawColours(await compileUiCss())
  const hoistedBlock = `:root {\n${[...hoisted].map(([name, raw]) => `  ${name}: ${raw};`).join('\n')}\n}\n`

  const { specs, renderPreviewBody } = await loadSpecs()
  const previews = new Map()
  for (const spec of specs) {
    files.set(`components/${spec.name}/README.md`, componentReadme(spec))
    const body = renderPreviewBody(spec)
    previews.set(
      `components/${spec.name}/preview.html`,
      `<!-- @dsCard group="${spec.group}" height=${spec.height} -->\n<!-- ${SPDX} -->\n${body}`,
    )
  }
  previews.set(
    'components/Cover/preview.html',
    `<!-- @dsCard group="Cover" height=540 -->\n<!-- ${SPDX} -->\n${renderCover({ name: source.name, tagline: 'Console-style components for quant and trading UIs' })}`,
  )

  const head = `/* ${SPDX} */\n/* 生成文件（pnpm --filter @katanaview/ui ds:build）：src/tokens/tokens.css、Tailwind 编出的 src/ui.css，以及两段补充（见各段的注释）。预览与产品共用这一份。 */\n`
  const base = `${head}${tokensCss}${uiCss}\n/* 组件里白色、黑色的透明度层：ui.css 的类里原来是裸色值，这里提成变量（值不变），换主题时从这里改。 */\n${hoistedBlock}`
  // 运行时才有值的变量：Radix 在打开的弹层上量好写进来，动效的 --k-in-* 由调用方覆盖。
  const known = declaredVars(base)
  const used = referencedVars([base, ...previews.values()].join('\n'))
  const runtime = [...used].filter((name) => !known.has(name)).sort(compare)
  files.set(
    'components/bundle.css',
    runtime.length
      ? `${base}\n/* 运行时才有值的变量：声明成 initial 等于没声明，带 fallback 的 var() 照常走 fallback；声明它们只是让设计系统的检查认得。 */\n${runtimeVarsBlock(runtime)}`
      : base,
  )
  for (const [path, content] of previews) files.set(path, content)
  return files
}

function listFiles(dir) {
  const out = []
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name)
      if (statSync(full).isDirectory()) walk(full)
      else out.push(relative(dir, full).split('\\').join('/'))
    }
  }
  try {
    walk(dir)
  } catch {
    /* 目录还没有 */
  }
  return out.sort(compare)
}

function write(dir, files) {
  rmSync(dir, { recursive: true, force: true })
  for (const [path, content] of files) {
    const full = join(dir, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = await generate()
  if (process.argv.includes('--check')) {
    const stale = []
    const existing = listFiles(target)
    for (const [path, content] of files) {
      let current = null
      try {
        current = readFileSync(join(target, path), 'utf8')
      } catch {
        /* 缺文件 */
      }
      if (current !== content) stale.push(path)
    }
    for (const path of existing) if (!files.has(path)) stale.push(`${path}（多出来的）`)
    if (stale.length) {
      console.error(
        `design-system/ 与代码对不上，跑 pnpm --filter @katanaview/ui ds:build 重新生成：\n  ${stale.join('\n  ')}`,
      )
      process.exit(1)
    }
    console.log(`design-system/ 与代码一致（${files.size} 个文件）`)
  } else {
    write(target, files)
    console.log(`design-system/ 已生成（${files.size} 个文件）`)
  }
}
