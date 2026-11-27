// SPDX-License-Identifier: AGPL-3.0-only
// 只列不跑：对每个给定的源文件，列出 vitest（vite-plus 带的 v5）认为与它相关的测试文件，供 `pnpm test:quick` 先看规模再决定跑多少（#2232）。
// 用法：node scripts/list-related-tests.mjs <源文件...>；stdout 最后一行是 JSON：{ "<源文件>": ["<测试文件>", ...] }（相对仓库根、斜杠分隔）。
// 为什么不用命令行：`vitest list --filesOnly` 不认 `--related`（v5.0.5 实测报 Unknown option），只有 Node API 能给「只列相关」。
// 照 vitest 的 `related` 逻辑：createVitest 带 related 配置，getRelevantTestSpecifications 沿 import 图过滤；
// 同一个实例里改 config.related 就能逐个文件再列，图已缓存，每个文件约 0.1–0.2 s（2026-11-21 实测）。
import { relative, resolve } from 'node:path'
import { createVitest } from 'vite-plus/test/node'

const files = process.argv.slice(2)
const root = process.cwd()
const toRel = (file) => relative(root, file).replaceAll('\\', '/')

const ctx = await createVitest('test', {
  watch: false,
  run: true,
  passWithNoTests: true,
  related: files.map((f) => resolve(root, f)),
  reporters: [],
})
const result = {}
try {
  for (const file of files) {
    ctx.config.related = [resolve(root, file)]
    const specs = await ctx.getRelevantTestSpecifications([])
    result[file] = [...new Set(specs.map((spec) => toRel(spec.moduleId)))].sort()
  }
} finally {
  await ctx.close()
}
process.stdout.write(`\n${JSON.stringify(result)}\n`)
