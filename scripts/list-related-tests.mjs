// SPDX-License-Identifier: AGPL-3.0-only
// 只列不跑：对每个给定的源文件，列出 vitest（vite-plus 带的 v5）认为与它相关的测试文件，供 `pnpm test:quick` 先看规模再决定跑多少（#2232）。
// 用法：node scripts/list-related-tests.mjs <源文件...>，或不带参数、从 stdin 读 JSON 数组（文件多时 Windows 命令行会超长，#2294）。
// stdout 最后一行是 JSON：{ "related": { "<源文件>": ["<测试文件>", ...] }, "testFiles": ["<给定文件里 vitest 会收的测试文件>"] }
// （路径都相对仓库根、斜杠分隔）。testFiles 给 test:quick 自检用：改动的测试文件至少要认出它自己。
// 为什么不用命令行：`vitest list --filesOnly` 不认 `--related`（v5.0.5 实测报 Unknown option），只有 Node API 能给「只列相关」。
// 照 vitest 的 `related` 逻辑：createVitest 带 related 配置，getRelevantTestSpecifications 沿 import 图过滤；
// 同一个实例里改 config.related 就能逐个文件再列，图已缓存，每个文件约 0.1–0.2 s（2026-11-21 实测）。
import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { createVitest } from 'vite-plus/test/node'
import { byName, toPosix } from './quick-related.mjs'

const args = process.argv.slice(2)
const files = args.length ? args : JSON.parse(readFileSync(0, 'utf8'))
const root = process.cwd()
const toRel = (file) => toPosix(relative(root, file))
// vitest 的模块图按正斜杠存路径：Windows 上 resolve 出来的反斜杠一个都对不上（#2294）。
const abs = (file) => toPosix(resolve(root, file))

const ctx = await createVitest('test', {
  watch: false,
  run: true,
  passWithNoTests: true,
  related: files.map(abs),
  reporters: [],
})
const related = {}
let testFiles
try {
  for (const file of files) {
    ctx.config.related = [abs(file)]
    const specs = await ctx.getRelevantTestSpecifications([])
    related[file] = [...new Set(specs.map((spec) => toRel(spec.moduleId)))].sort(byName)
  }
  testFiles = files.filter((file) => ctx.projects.some((project) => project.matchesTestGlob(abs(file), () => '')))
} finally {
  await ctx.close()
}
process.stdout.write(`\n${JSON.stringify({ related, testFiles })}\n`)
