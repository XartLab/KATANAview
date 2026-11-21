// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm test:quick` 的「相关单测预算」（#2232）的纯逻辑：不碰文件系统与子进程，方便单测。
// 为什么要预算：`vitest related` 沿 import 图找测试，碰到经 `export *` 总出口导出的文件（例：packages/market/src/wire/dataset.ts）
// 就退化成几乎全量（2026-11-21 在 47107e3 上实测：340 个文件、494 s），快检查一分钟跑不完就是 bug（用户 2026-11-18 定）。
import { basename, dirname } from 'node:path'

// 依据：推导。普通改动 46–51 个测试文件约 26 s（2 核机器，2026-11-21 实测，#2232），约 0.5 s / 文件，
// 100 个约 50 s，再加 vp check 与结构检查（约 10 s）落在一分钟内。
export const QUICK_TEST_FILE_BUDGET = 100

// TEST_QUICK_BUDGET：未设用默认；0 = 不设预算（照旧全跑相关）；其余必须是正整数，写错直接报错，不悄悄退回默认。
export const readBudget = (env) => {
  const raw = env.TEST_QUICK_BUDGET
  if (raw === undefined || raw.trim() === '') return QUICK_TEST_FILE_BUDGET
  if (!/^\d+$/.test(raw.trim())) throw new Error(`TEST_QUICK_BUDGET 必须是非负整数（0 = 不设预算），收到「${raw}」`)
  return Number(raw.trim())
}

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// `x.test.ts`、`x.spec.tsx` 这类测试文件对应的源文件主名：`x`。
const testStem = (file) => basename(file).replace(/\.(?:test|spec)\.[cm]?[jt]sx?$/, '')
const sourceStem = (file) => basename(file).replace(/\.[cm]?[jt]sx?$/, '')

// 枢纽文件的「近旁」测试：相关清单里与改动文件在同一目录的，加上同名测试（x.ts → x.test.ts，不论放在哪个目录）。
export const nearTests = (file, related) =>
  related.filter((test) => dirname(test) === dirname(file) || testStem(test) === sourceStem(file))

// perFile：改动文件 → 它各自的相关测试文件（相对仓库根、斜杠分隔）。
// 返回 files（要跑的）、total（全部相关的，去重）、hubs（超预算的枢纽文件与它们被削到几个）、partial（是否削了）。
export const pickQuickTests = (perFile, budget) => {
  const total = [...new Set(Object.values(perFile).flat())].sort(byName)
  if (budget <= 0 || total.length <= budget) return { files: total, total, hubs: [], partial: false }
  const files = new Set()
  const hubs = []
  for (const [file, related] of Object.entries(perFile)) {
    if (related.length <= budget) {
      for (const test of related) files.add(test)
      continue
    }
    const near = nearTests(file, related)
    for (const test of near) files.add(test)
    hubs.push({ file, related: related.length, kept: near.length })
  }
  return { files: [...files].sort(byName), total, hubs, partial: hubs.length > 0 }
}

export const hubNotice = (hub) =>
  `改动碰到枢纽文件 ${hub.file}（相关 ${hub.related} 个测试文件），只跑了它近旁的 ${hub.kept} 个；全量留给 merge:batch 与 CI`
