// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { findScratchpad, isScanned } from './check-scratchpad.mjs'

// 扫全仓库的那一遍只在 `pnpm lint:scratchpad` 里跑（pnpm test 在单测之前跑它，CI 上约 0.3 s）。
// 单测里不再扫一遍：同一件事查两次，单测那次跟几百个文件抢 CPU 与磁盘，CI 上 6.6 s 超时（#2215）。

describe('草稿目录检查', () => {
  it('命中引用草稿目录的行，报出行号', () => {
    expect(findScratchpad("ok\nawait page.screenshot({ path: '.scratchpad/a.png' })\nok")).toEqual([2])
    expect(findScratchpad('`.scratchpad/rt-${width}.png` 和 ./.scratchpad/x')).toEqual([1])
    expect(findScratchpad('scratchpad 目录\n草稿')).toEqual([])
  })

  it('扫测试、源码、脚本、文档与包；.gitignore 和 AGENTS.md 不查', () => {
    expect(isScanned('e2e/a.spec.ts')).toBe(true)
    expect(isScanned('packages/chart/e2e/a.spec.ts')).toBe(true)
    expect(isScanned('packages/desktop/scripts/smoke.mjs')).toBe(true)
    expect(isScanned('docs/contributing/testing.md')).toBe(true)
    expect(isScanned('.gitignore')).toBe(false)
    expect(isScanned('packages/chart/.gitignore')).toBe(false)
    expect(isScanned('packages/chart/AGENTS.md')).toBe(false)
    expect(isScanned('AGENTS.md')).toBe(false)
    expect(isScanned('scripts/check-scratchpad.mjs')).toBe(false)
  })
})
