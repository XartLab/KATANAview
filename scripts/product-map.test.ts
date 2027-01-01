// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { expect, it } from 'vite-plus/test'

// 点了没反应的入口（弹窗没登记、面板不存在、组件没实现）会让脚本退出码变 1，这里跟着红。
it('界面里的每个跳转都有去处', () => {
  const out = execFileSync(process.execPath, ['scripts/product-map.mjs'], { encoding: 'utf8' })
  expect(out).toMatch(/面板 \d{2,}，分析工具 \d{2,}/)
  // 抽取坏掉时数字会塌，别让空图通过
  expect(Number(out.match(/跳转点 (\d+)/)![1])).toBeGreaterThan(150)
})
