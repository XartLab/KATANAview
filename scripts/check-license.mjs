// SPDX-License-Identifier: AGPL-3.0-only
// 许可证检查（`pnpm lint:license`）。整仓是 AGPL-3.0-only（决策记录见 docs/decisions.md，包规范见 docs/contributing/packages.md）：
// 1. 根目录和每个包的 package.json 的 license 字段都是 AGPL-3.0-only；
// 2. 每个包目录里有一份 LICENSE，跟根目录的逐字节相同（npm 只收包目录里的真实文件，符号链接会被丢掉）；
// 3. 每个源码文件（ts、tsx、js、mjs、cjs、css、html、py、sh）开头有一行 SPDX-License-Identifier: AGPL-3.0-only；
//    原样搬进来的第三方源码（VENDORED 里的目录）写它自己的许可证，目录里放一份原许可证全文。
//    新文件也查（git 里没提交、也没被 .gitignore 挡住的），所以加了新文件忘记写头，本地 pnpm test 就红。
// LICENSE 全文取自 SPDX 官方的 license-list-data（spdx/license-list-data@31ba1a5，text/AGPL-3.0-only.txt，2026-10-17 读取）。
// 用法：node scripts/check-license.mjs        检查
//       node scripts/check-license.mjs --fix  给没有头的源码文件补上头（其余问题要手工改）
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const LICENSE_ID = 'AGPL-3.0-only'
const TAG = `SPDX-License-Identifier: ${LICENSE_ID}`
const SLASH_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.mts', '.cts'])
const CSS_EXTENSIONS = new Set(['.css'])
const HASH_EXTENSIONS = new Set(['.py', '.sh'])
const HTML_EXTENSIONS = new Set(['.html'])

// 脚本每次重写的生成文件：头会被冲掉，不要求。
const GENERATED = new Set(['packages/ui/src/tokens/tokens.css'])

// 从 XartLab/Agentskills 整目录复制来的 Agent 技能：许可证在每个技能目录的 LICENSE 里，文件按哈希核对（.agentskills），不加头。
const SKILL_COPIES = '.claude/skills/'

// 搬进来的第三方源码：目录 → 它的许可证（来历见目录里的 README.md）。
// 锦鲤池的上游没有许可证文件，用户 2026-10-27 定「注明出处直接用」：标识是自定义的 LicenseRef-，
// 目录里放的不是许可证全文而是授权说明（authorization.md）。脚本只按目录认标识，对目录里放什么没有要求。
export const VENDORED = [
  ['packages/chart/src/studies/pine/vendor/', 'MIT'],
  ['src/ui/koi-pond/vendor/', 'LicenseRef-KoiPond-Attribution'],
  ['factory/', 'GPL-3.0-only'],
  // shadcn/ui 起步代码（MIT，Copyright (c) 2023 shadcn），拷进来后归我们改，头仍写原许可证（决策记录 0049）。
  ['packages/ui/src/primitives/', 'MIT'],
]

/** 这个文件头上该写哪个许可证。 */
export const licenseOf = (path) => VENDORED.find(([dir]) => path.startsWith(dir))?.[1] ?? LICENSE_ID

export function headerFor(path) {
  const extension = extname(path)
  if (SLASH_EXTENSIONS.has(extension)) return `// ${TAG}`
  if (CSS_EXTENSIONS.has(extension)) return `/* ${TAG} */`
  if (HASH_EXTENSIONS.has(extension)) return `# ${TAG}`
  if (HTML_EXTENSIONS.has(extension)) return `<!-- ${TAG} -->`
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

export function addHeader(path, text) {
  const header = headerFor(path)
  if (header === null || hasHeader(text)) return text
  // #! 必须是第一行；<!doctype> 之前放注释虽合规，仍照惯例让它留在第一行
  if (text.startsWith('#!') || /^<!doctype/i.test(text)) {
    const end = text.indexOf('\n')
    return end === -1 ? `${text}\n${header}\n` : `${text.slice(0, end + 1)}${header}\n${text.slice(end + 1)}`
  }
  return `${header}\n${text}`
}

function sourceFiles() {
  const output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return output
    .split('\0')
    .filter(
      (file) =>
        file !== '' &&
        headerFor(file) !== null &&
        !GENERATED.has(file) &&
        !file.startsWith(SKILL_COPIES) &&
        existsSync(file),
    )
}

export function check(root = '.') {
  const problems = []
  const rootLicense = join(root, 'LICENSE')
  if (!existsSync(rootLicense)) problems.push('根目录缺 LICENSE')

  const manifests = [join(root, 'package.json')]
  const packagesDir = join(root, 'packages')
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = join(packagesDir, entry.name)
    if (!existsSync(join(dir, 'package.json'))) continue
    manifests.push(join(dir, 'package.json'))
    const license = join(dir, 'LICENSE')
    if (!existsSync(license)) problems.push(`${license}：缺 LICENSE`)
    else if (existsSync(rootLicense) && !readFileSync(license).equals(readFileSync(rootLicense)))
      problems.push(`${license}：跟根目录的 LICENSE 不是逐字节相同`)
  }
  for (const manifest of manifests) {
    const { license } = JSON.parse(readFileSync(manifest, 'utf8'))
    if (license !== LICENSE_ID) problems.push(`${manifest}：license 要写 ${LICENSE_ID}，现在是 ${String(license)}`)
  }
  return problems
}

function main() {
  const fix = process.argv.includes('--fix')
  const problems = check()
  const missing = []
  for (const file of sourceFiles()) {
    const text = readFileSync(file, 'utf8')
    const id = licenseOf(file)
    if (hasHeader(text, id)) continue
    if (fix && id === LICENSE_ID) writeFileSync(file, addHeader(file, text))
    else missing.push(file)
  }
  if (missing.length > 0) {
    problems.push(
      `${missing.length} 个源码文件开头缺 SPDX 头（运行 node scripts/check-license.mjs --fix 补上）：`,
      ...missing.slice(0, 20).map((file) => `  ${file}`),
      ...(missing.length > 20 ? [`  …还有 ${missing.length - 20} 个`] : []),
    )
  }
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exitCode = 1
  } else console.log('许可证检查通过')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
