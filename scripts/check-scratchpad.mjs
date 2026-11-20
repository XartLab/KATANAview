// SPDX-License-Identifier: AGPL-3.0-only
// 草稿目录检查（`pnpm lint:scratchpad`，#1150）。`.scratchpad/` 只属于个人，AGENTS.md「开工前」规定仓库里的
// 代码、测试、文档都不许引用它：测试要留产物就写 `testInfo.outputPath()`，脚本要落盘就用系统临时目录，文档用占位变量。
// 扫描 e2e/、src/、scripts/、docs/、packages/ 下受控的文件；`.gitignore` 与 AGENTS.md 本来就要写这个名字，不查；
// 本脚本与它的测试写着这个词本身，也不查。
// 用法：node scripts/check-scratchpad.mjs   检查（有问题 exit 1，逐条打出 文件:行号）
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCANNED = /^(?:e2e|src|scripts|docs|packages)\//
const EXEMPT_NAMES = ['.gitignore', 'AGENTS.md']
// scripts/verify/common.mjs：`pnpm verify` 的证据包与状态按 #2200 落在草稿目录的 verify/ 下，路径只在这一个文件里写出来，别的文件从它取。
export const EXEMPT_FILES = [
  'scripts/check-scratchpad.mjs',
  'scripts/check-scratchpad.test.ts',
  'scripts/verify/common.mjs',
]
const PATTERN = /\.scratchpad/

/** 一段文本里引用草稿目录的行号（从 1 开始）。 */
export function findScratchpad(text) {
  const lines = []
  text.split('\n').forEach((line, index) => {
    if (PATTERN.test(line)) lines.push(index + 1)
  })
  return lines
}

export function isScanned(file) {
  return SCANNED.test(file) && !EXEMPT_NAMES.includes(basename(file)) && !EXEMPT_FILES.includes(file)
}

export function check() {
  const output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  const problems = []
  for (const file of output.split('\0').filter((name) => name !== '' && isScanned(name))) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue // 已删除或不可读的条目跳过
    }
    if (text.includes('\0')) continue // 二进制文件
    for (const line of findScratchpad(text)) problems.push(`${file}:${line}`)
  }
  return problems
}

function main() {
  const problems = check()
  if (problems.length > 0) {
    console.error(
      `仓库里不许引用 .scratchpad/（测试用 testInfo.outputPath()，脚本用系统临时目录，#1150）：\n${problems.join('\n')}`,
    )
    process.exitCode = 1
  } else console.log('草稿目录检查通过')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
