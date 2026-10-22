// SPDX-License-Identifier: AGPL-3.0-only
// 组件文件命名检查（`pnpm lint:structure`）。ls-lint 只管大小写，管不到「这是不是组件文件」，这里补上：
// - 首字母大写的 .tsx 是组件文件，必须导出同名组件（ChartBody.tsx 导出 ChartBody），按组件名就能找到文件；
// - 短横线小写的 .tsx 不许导出组件（首字母大写、后面跟小写的函数或常量），组件放进自己的同名文件。
// 用法：node scripts/check-components.mjs <目录>...
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path)
    return entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx') ? [path] : []
  })
}

const exportedNames = (source) =>
  [...source.matchAll(/^export (?:default )?(?:async )?(?:function|const|let|class) ([A-Za-z0-9_$]+)/gm)].map(
    (match) => match[1],
  )
const isComponentName = (name) => /^[A-Z][a-z]/.test(name)

const problems = []
for (const file of process.argv.slice(2).flatMap(sources)) {
  const name = basename(file, '.tsx')
  const names = exportedNames(readFileSync(file, 'utf8'))
  if (/^[A-Z]/.test(name)) {
    if (!names.includes(name)) problems.push(`${file}：首字母大写的组件文件要导出同名组件 ${name}`)
  } else {
    const components = names.filter(isComponentName)
    if (components.length > 0)
      problems.push(`${file}：导出了组件 ${components.join('、')}，组件要放进首字母大写的同名文件`)
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log('组件文件命名检查通过')
