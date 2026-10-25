// SPDX-License-Identifier: AGPL-3.0-only
// 内部机器名检查（`pnpm lint:names`）。仓库公开后，受控文件里不许出现内部机器名、内部 runner 标签和本机路径（#768）：
// 1. 机器名（AU-5090、XART-80 之类）与本机目录（F:/ci、D:\projects）一律不许出现；
// 2. 5070X 只在三个路由标识里允许：仓库变量 CI_5070X_ENABLED，与 runner 标签 ci-5070x-linux、ci-5070x-docker。
//    它们是 ci.yml 的 runs-on 与仓库变量的真名，改了就断路由，所以按原样保留，检查时先整体剔除再查。
// 写在注释、文档里的机器名要换成「实测」「自托管 runner」「<runner 目录>」这类中性说法。
// 本脚本与它的测试文件本身写着这些词，不扫描自己。
// 用法：node scripts/check-internal-names.mjs   检查（有问题 exit 1）
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// 受控的禁用模式（不区分大小写）。
export const FORBIDDEN = [
  { name: '内部机器名 AU-5090', pattern: /au-5090/i },
  { name: '内部机器名 XART-80', pattern: /xart-80/i },
  { name: '内部机器名 5070X', pattern: /5070x/i },
  { name: '本机目录 F:/ci', pattern: /f:\/ci/i },
  { name: '本机目录 D:\\projects', pattern: /d:[\\/]+projects/i },
]

// 路由标识：仓库变量与 runner 标签的真名，只在这些精确写法里允许出现。
export const ALLOWED_ROUTING_TOKENS = ['CI_5070X_ENABLED', 'ci-5070x-linux', 'ci-5070x-docker']

// 不扫描的文件：本脚本与它的测试（它们要写出禁用词本身）。
export const EXEMPT_FILES = ['scripts/check-internal-names.mjs', 'scripts/check-internal-names.test.ts']

/** 一行里查出的禁用词（先剔除允许的路由标识）。返回命中的模式名列表，没有就是空数组。 */
export function findForbiddenInLine(line) {
  let rest = line
  for (const token of ALLOWED_ROUTING_TOKENS) rest = rest.split(token).join('')
  return FORBIDDEN.filter(({ pattern }) => pattern.test(rest)).map(({ name }) => name)
}

/** 一段文本里的问题：[{ line, names }]，行号从 1 开始。 */
export function findForbidden(text) {
  const hits = []
  text.split('\n').forEach((line, index) => {
    const names = findForbiddenInLine(line)
    if (names.length > 0) hits.push({ line: index + 1, names })
  })
  return hits
}

function trackedFiles() {
  const output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return output.split('\0').filter((file) => file !== '' && !EXEMPT_FILES.includes(file))
}

export function check() {
  const problems = []
  for (const file of trackedFiles()) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue // 已删除或不可读的条目跳过
    }
    if (text.includes('\0')) continue // 二进制文件
    for (const { line, names } of findForbidden(text)) {
      problems.push(`${file}:${line}：${names.join('、')}`)
    }
  }
  return problems
}

function main() {
  const problems = check()
  if (problems.length > 0) {
    console.error(`受控文件里有内部机器名、本机路径（改成中性说法，#768）：\n${problems.slice(0, 50).join('\n')}`)
    if (problems.length > 50) console.error(`…还有 ${problems.length - 50} 处`)
    process.exitCode = 1
  } else console.log('内部机器名检查通过')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
