// SPDX-License-Identifier: AGPL-3.0-only
// 许可证检查（`pnpm lint:license`）。整仓是 AGPL-3.0-only，组件库 packages/ui（@katana-ui/react）曾是仓库里唯一的 MIT 包，现在搬到 XartLab/KatanaUI 了（#2），这里的「按包定许可证」机制留着（PACKAGE_LICENSES 里的 ui 是历史条目，没有对应目录，不起作用；用户 2026-11-14 定 MIT，#1876；决策记录见 docs/decisions.md，包规范见 docs/contributing/packages.md）：
// 1. 根目录和每个包的 package.json 的 license 字段，是这个包该有的许可证（PACKAGE_LICENSES 里的包 MIT，其余 AGPL-3.0-only）；
// 2. 每个包目录里有一份 LICENSE（npm 只收包目录里的真实文件，符号链接会被丢掉）：AGPL 的包跟根目录的逐字节相同，MIT 的包是下面的 MIT_TEXT 全文；
// 3. 每个源码文件（ts、tsx、js、mjs、cjs、css、html、py、sh）开头有一行 SPDX-License-Identifier，写这个文件该有的许可证：
//    packages/ui 里写 MIT，其余写 AGPL-3.0-only；原样搬进来的第三方源码（VENDORED 里的目录）写它自己的许可证，目录里放一份原许可证全文。
//    新文件也查（git 里没提交、也没被 .gitignore 挡住的），所以加了新文件忘记写头，本地 pnpm test 就红。
// LICENSE 全文取自 SPDX 官方的 license-list-data（spdx/license-list-data@31ba1a5，text/AGPL-3.0-only.txt，2026-10-17 读取）。
// MIT 全文取自同一份 license-list-data（spdx/license-list-data@3184648，text/MIT.txt，2026-11-14 读取，只把 `<year> <copyright holders>` 换成版权行）；
// 版权行 `Copyright (c) 2026 Curry` 待用户确认署名（#1876）。
// 用法：node scripts/check-license.mjs        检查
//       node scripts/check-license.mjs --fix  给没有头的源码文件补上头，并把写错的头改过来
//                                             （组件库里写 AGPL-3.0-only 的改成 MIT，组件库外写 MIT 的改回 AGPL-3.0-only；其余问题要手工改）
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const LICENSE_ID = 'AGPL-3.0-only'
export const MIT_ID = 'MIT'
export const GPL_ID = 'GPL-3.0-only'

// 按包定许可证：这里没有的包都是 LICENSE_ID。@katana-ui/react 要给别的量化项目（包括不是 AGPL 的）和外人用，所以是 MIT（#1876）。
// MIT 的包不许依赖 AGPL 的包：.dependency-cruiser.cjs 的 ui-standalone 守着。
// pine-wasm 整个是搬来的 GPL-3.0-only 代码（degenview 的 Pine 引擎，#2151）：GPL-3.0 第 13 条允许与 AGPL-3.0 合并使用，包自己按 GPL-3.0-only 写；
// 它的 LICENSE 是上游的全文，这里不比对内容（只查有没有、开头是不是 GPL 第 3 版）。
// volume-field 是我们自己的 Rust 库 katana-volume-field（XartLab，MIT）的快照与加载器（#2819），整包 MIT；
// LICENSE 照 pine-wasm 的先例放上游的原文，要跟包里的上游快照 upstream/LICENSE 逐字节相同（UPSTREAM_LICENSES）。
export const PACKAGE_LICENSES = { ui: MIT_ID, 'widget-sdk': MIT_ID, 'pine-wasm': GPL_ID, 'volume-field': MIT_ID }
const UPSTREAM_LICENSES = { 'volume-field': 'upstream/LICENSE' }
const MIT_TEXT = `MIT License

Copyright (c) 2026 Curry

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
USE OR OTHER DEALINGS IN THE SOFTWARE.
`
const SLASH_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.mts', '.cts'])
const CSS_EXTENSIONS = new Set(['.css'])
const HASH_EXTENSIONS = new Set(['.py', '.sh'])
const HTML_EXTENSIONS = new Set(['.html'])

// 从 XartLab/Agentskills 整目录复制来的 Agent 技能：许可证在每个技能目录的 LICENSE 里，文件按哈希核对（.agentskills），不加头。
const SKILL_COPIES = '.claude/skills/'

// 搬进来的第三方源码：目录 → 它的许可证（来历见目录里的 README.md）。
// 锦鲤池的上游没有许可证文件，用户 2026-10-27 定「注明出处直接用」：标识是自定义的 LicenseRef-，
// 目录里放的不是许可证全文而是授权说明（authorization.md）。脚本只按目录认标识，对目录里放什么没有要求。
export const VENDORED = [
  // 账户白板的画布与批注来自 design-pipeline，示例来自 KatanaUI，原许可证见同目录 LICENSE、LICENSE-katanaui。
  ['design/account-board/annotate.js', MIT_ID],
  ['design/account-board/canvas.js', MIT_ID],
  ['design/account-board/gallery/', MIT_ID],
  // 社区指标各带原 Pine 脚本的许可证（先匹配这一条），其余是上游包自己的 MIT。
  ['packages/chart/src/studies/pine/vendor/community/', 'MPL-2.0'],
  ['packages/chart/src/studies/pine/vendor/', 'MIT'],
  ['src/ui/koi-pond/vendor/', 'LicenseRef-KoiPond-Attribution'],
  ['factory/', 'GPL-3.0-only'],
  // 扩展包模板与两个样板包（#2060）：给作者拷走用的，MIT（模板以后搬到独立仓库）；目录里各放一份 LICENSE。
  ['templates/katana-pack/', 'MIT'],
  ['packages/service/example-packs/', 'MIT'],
]

/** 这个文件头上该写哪个许可证。 */
export const licenseOf = (path) => VENDORED.find(([dir]) => path.startsWith(dir))?.[1] ?? packageLicenseOf(path)

/** 这个路径所在的包该有的许可证（不看 VENDORED）；包外的都是 AGPL-3.0-only。 */
export function packageLicenseOf(path) {
  const name = /^packages\/([^/]+)\//.exec(path)?.[1]
  return (name !== undefined && PACKAGE_LICENSES[name]) || LICENSE_ID
}

export const packageLicenseText = (name, rootLicenseText) =>
  PACKAGE_LICENSES[name] === MIT_ID ? MIT_TEXT : rootLicenseText

export function headerFor(path, id = LICENSE_ID) {
  const extension = extname(path)
  const tag = `SPDX-License-Identifier: ${id}`
  if (SLASH_EXTENSIONS.has(extension)) return `// ${tag}`
  if (CSS_EXTENSIONS.has(extension)) return `/* ${tag} */`
  if (HASH_EXTENSIONS.has(extension)) return `# ${tag}`
  if (HTML_EXTENSIONS.has(extension)) return `<!-- ${tag} -->`
  return null
}

// 头必须在文件最前面（#! 行或 <!doctype> 行之后），只看前三行，免得正文里提到这个标识就算数。
export function hasHeader(text, id = LICENSE_ID) {
  const tag = `SPDX-License-Identifier: ${id}`
  return text
    .split('\n', 3)
    .slice(0, 3)
    .some((line) => line.includes(tag))
}

const isVendored = (path) => VENDORED.some(([dir]) => path.startsWith(dir))

// 单独成一个标识的头（不是 `AGPL-3.0-only AND MIT` 这类组合）：--fix 只改写这两种。
const PLAIN_TAG = /SPDX-License-Identifier: (AGPL-3\.0-only|MIT)(?=\s*(?:\*\/|-->|$))/

/** 前三行里写着的单一标识（AGPL-3.0-only 或 MIT）；没有、或是组合写法就是 null。 */
export function plainHeaderId(text) {
  for (const line of text.split('\n', 3).slice(0, 3)) {
    const match = PLAIN_TAG.exec(line)
    if (match) return match[1]
  }
  return null
}

/** 这个文件的头有什么问题：'missing' 没有头，'wrong' 写了另一个许可证（只在 packages 与包外的两种自有许可证之间认），null 没问题。 */
export function headerProblem(path, text) {
  const id = licenseOf(path)
  if (hasHeader(text, id)) return null
  const found = plainHeaderId(text)
  return found !== null && found !== id && !isVendored(path) ? 'wrong' : 'missing'
}

/** 第三方搬来的目录里的头要人看，--fix 不碰；其余文件 --fix 都能处理。 */
export const isFixable = (path) => !isVendored(path)

export function addHeader(path, text, id = licenseOf(path)) {
  const header = headerFor(path, id)
  if (header === null || hasHeader(text, id)) return text
  // #! 必须是第一行；<!doctype> 之前放注释虽合规，仍照惯例让它留在第一行
  if (text.startsWith('#!') || /^<!doctype/i.test(text)) {
    const end = text.indexOf('\n')
    return end === -1 ? `${text}\n${header}\n` : `${text.slice(0, end + 1)}${header}\n${text.slice(end + 1)}`
  }
  return `${header}\n${text}`
}

/** 补上缺的头，并把写错的头改成这个文件该有的许可证（只换标识，注释的写法与位置不动）。 */
export function fixHeader(path, text) {
  const id = licenseOf(path)
  if (!isFixable(path) || hasHeader(text, id)) return text
  if (plainHeaderId(text) === null) return addHeader(path, text, id)
  const lines = text.split('\n')
  for (let i = 0; i < Math.min(3, lines.length); i += 1)
    if (PLAIN_TAG.test(lines[i])) {
      lines[i] = lines[i].replace(PLAIN_TAG, `SPDX-License-Identifier: ${id}`)
      break
    }
  return lines.join('\n')
}

function sourceFiles() {
  const output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return output
    .split('\0')
    .filter((file) => file !== '' && headerFor(file) !== null && !file.startsWith(SKILL_COPIES) && existsSync(file))
}

export function check(root = '.') {
  const problems = []
  // 报出来的路径一律用「/」：Windows 上 join 拼出反斜杠，跟文档、测试里写的路径对不上（#1896）。
  const shown = (path) => path.replaceAll('\\', '/')
  const rootLicense = join(root, 'LICENSE')
  if (!existsSync(rootLicense)) problems.push('根目录缺 LICENSE')

  const manifests = [[join(root, 'package.json'), LICENSE_ID]]
  const packagesDir = join(root, 'packages')
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = join(packagesDir, entry.name)
    if (!existsSync(join(dir, 'package.json'))) continue
    const expected = PACKAGE_LICENSES[entry.name] ?? LICENSE_ID
    manifests.push([join(dir, 'package.json'), expected])
    const license = join(dir, 'LICENSE')
    if (!existsSync(license)) problems.push(`${shown(license)}：缺 LICENSE`)
    else if (expected === MIT_ID && UPSTREAM_LICENSES[entry.name]) {
      const source = join(dir, UPSTREAM_LICENSES[entry.name])
      const text = readFileSync(license, 'utf8')
      if (!text.startsWith('MIT License') || !existsSync(source) || readFileSync(source, 'utf8') !== text)
        problems.push(`${shown(license)}：要是上游的 MIT 原文，跟 ${UPSTREAM_LICENSES[entry.name]} 逐字节相同`)
    } else if (expected === MIT_ID) {
      if (readFileSync(license, 'utf8') !== MIT_TEXT)
        problems.push(`${shown(license)}：不是 MIT 全文（见 scripts/check-license.mjs 的 MIT_TEXT）`)
    } else if (expected === GPL_ID) {
      const head = readFileSync(license, 'utf8').slice(0, 200)
      if (!/GNU GENERAL PUBLIC LICENSE\s+Version 3,/.test(head))
        problems.push(`${shown(license)}：不是 GPL 第 3 版的全文`)
    } else if (existsSync(rootLicense) && !readFileSync(license).equals(readFileSync(rootLicense)))
      problems.push(`${shown(license)}：跟根目录的 LICENSE 不是逐字节相同`)
  }
  for (const [manifest, expected] of manifests) {
    const { license } = JSON.parse(readFileSync(manifest, 'utf8'))
    if (license !== expected) problems.push(`${shown(manifest)}：license 要写 ${expected}，现在是 ${String(license)}`)
  }
  return problems
}

/** 查（fix 时顺手改）这些文件的头：缺头的补上，写错的改过来；返回改不了的。 */
export function scanFiles(files, { read, write, fix }) {
  const missing = []
  const wrong = []
  for (const file of files) {
    const text = read(file)
    const problem = headerProblem(file, text)
    if (problem === null) continue
    if (fix && isFixable(file)) write(file, fixHeader(file, text))
    else (problem === 'wrong' ? wrong : missing).push(file)
  }
  return { missing, wrong }
}

const list = (files) => [
  ...files.slice(0, 20).map((file) => `  ${file}`),
  ...(files.length > 20 ? [`  …还有 ${files.length - 20} 个`] : []),
]

function main() {
  const fix = process.argv.includes('--fix')
  const problems = check()
  const { missing, wrong } = scanFiles(sourceFiles(), {
    read: (file) => readFileSync(file, 'utf8'),
    write: writeFileSync,
    fix,
  })
  if (missing.length > 0)
    problems.push(
      `${missing.length} 个源码文件开头缺 SPDX 头（运行 node scripts/check-license.mjs --fix 补上）：`,
      ...list(missing),
    )
  if (wrong.length > 0)
    problems.push(
      `${wrong.length} 个源码文件开头的 SPDX 头许可证写错了（packages/ui 里要 MIT，其余要 ${LICENSE_ID}；运行 node scripts/check-license.mjs --fix 改过来）：`,
      ...list(wrong),
    )
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exitCode = 1
  } else console.log('许可证检查通过')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
