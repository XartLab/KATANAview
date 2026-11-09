// SPDX-License-Identifier: AGPL-3.0-only
// 浏览器测试写法检查（`pnpm lint:practice`）：用 design-pipeline 的 `browser-practice/lint.cjs` 静态扫 e2e 的 spec，
// 查固定时长等待（waitForTimeout）、把一次性读到的状态放进 expect（不重试，读到过渡态就误报）、按结构位置定位（nth-child、xpath）。
// 规则思路出自 currents-dev/playwright-best-practices-skill（MIT），检查器在 design-pipeline 仓库，这里不抄一份：
// docs/contributing/testing.md 已经规定验证工具缺的能力回 design-pipeline 补。
//
// 棘轮，只许减不许增（照 .dependency-cruiser-known-violations.json 的做法）：现有违规按「文件 + 规则」记个数
// 在 scripts/browser-practice-baseline.json，某个文件的某条规则比记下的多、或出现记录里没有的文件，就红；少了不红，
// 但提示用 --update 把记录收紧，免得之后又悄悄长回来。按个数记而不是按行号，改动无关的行不会让记录失效。
// 例外写法：同一行或上一行写 `browser-practice-allow <规则 id>: <理由>`（放进 // 注释，理由必填）。
//
// 找不到 design-pipeline 的检查器时跳过并退出 0（CI 的容器里没有它）；加 --require 则当作失败。
// design-pipeline 的路径：环境变量 DESIGN_PIPELINE，默认仓库根旁边的 ../design-pipeline。
// 用法：node scripts/check-browser-practice.mjs [--update] [--require]
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
export const BASELINE = join(ROOT, 'scripts/browser-practice-baseline.json')
export const TARGETS = ['e2e', 'packages/chart/e2e']
const LINT = 'skill/tools/browser-practice/lint.cjs'

/** 检查器的 findings 按「文件 → 规则 → 个数」数一遍；文件路径统一成相对仓库根的正斜杠。 */
export function tally(findings, root = ROOT) {
  const counts = {}
  for (const { file, rule } of findings) {
    const key = relative(root, resolve(root, file)).replaceAll('\\', '/')
    counts[key] ??= {}
    counts[key][rule] = (counts[key][rule] ?? 0) + 1
  }
  return counts
}

/** 键排好序，记录文件的 diff 才稳定。 */
const sorted = (counts) =>
  Object.fromEntries(
    Object.keys(counts)
      .sort()
      .map((file) => [file, Object.fromEntries(Object.entries(counts[file]).sort(([a], [b]) => a.localeCompare(b)))]),
  )

/** 现状对记录：变多的（含新文件、新规则）要红，变少的提示收紧。 */
export function compare(current, baseline) {
  const worse = []
  const better = []
  for (const file of new Set([...Object.keys(current), ...Object.keys(baseline)])) {
    for (const rule of new Set([...Object.keys(current[file] ?? {}), ...Object.keys(baseline[file] ?? {})])) {
      const now = current[file]?.[rule] ?? 0
      const was = baseline[file]?.[rule] ?? 0
      if (now > was) worse.push({ file, rule, was, now })
      else if (now < was) better.push({ file, rule, was, now })
    }
  }
  return { worse, better }
}

function main(argv) {
  const root = process.env.DESIGN_PIPELINE ?? resolve(ROOT, '../design-pipeline')
  const lint = join(root, LINT)
  if (!existsSync(lint)) {
    const message = `找不到 design-pipeline 的检查器 ${lint}（用环境变量 DESIGN_PIPELINE 指路径）`
    if (argv.includes('--require')) {
      console.error(`浏览器测试写法检查：${message}`)
      return 1
    }
    console.log(`浏览器测试写法检查：跳过。${message}`)
    return 0
  }
  const run = spawnSync(process.execPath, [lint, ...TARGETS, '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  })
  // 退出码 0 干净、2 有违规、1 用法错误；有违规也照常出 JSON。
  if (run.status !== 0 && run.status !== 2) {
    console.error(`检查器失败（退出码 ${run.status}）：${run.stderr || run.stdout}`)
    return 1
  }
  const current = tally(JSON.parse(run.stdout).findings)
  if (argv.includes('--update')) {
    writeFileSync(BASELINE, `${JSON.stringify(sorted(current), null, 2)}\n`)
    console.log(`浏览器测试写法检查：记录已更新，${Object.keys(current).length} 个文件。`)
    return 0
  }
  const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {}
  const { worse, better } = compare(current, baseline)
  for (const { file, rule, was, now } of worse) console.error(`${file} [${rule}] ${was} → ${now}`)
  if (worse.length) {
    console.error(
      '\n浏览器测试写法检查没过：上面这些比记录里多。改成可重试的断言（await expect(locator).toXxx() 或 expect.poll()）、' +
        '等具体条件而不是固定时长、用 getByRole / getByLabel / getByTestId 定位；规则细节：' +
        `${join(root, 'skill/references/browser-practices.md')}`,
    )
    return 1
  }
  if (better.length)
    console.log(
      `浏览器测试写法检查：有 ${better.length} 处比记录少，跑 node scripts/check-browser-practice.mjs --update 把记录收紧。`,
    )
  else console.log('浏览器测试写法检查：没有比记录多的违规。')
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2))
