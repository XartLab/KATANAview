// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import { TOUR_STEPS } from './workspace-tour'

// 工作区教程（#2290）：卡片贴的元素在界面代码里真的有。

/** src 下界面代码（不含测试）里写着的全部类名。 */
function uiClassNames(): Set<string> {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const files = (readdirSync(root, { recursive: true, encoding: 'utf8' }) as string[]).filter(
    (file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'),
  )
  const names = new Set<string>()
  for (const file of files)
    for (const [token] of readFileSync(join(root, file), 'utf8').matchAll(/\bkc-[a-z0-9-]+/g)) names.add(token)
  return names
}

// 这里只查类名还在；复合选择器（第一个格子的头部）在真页面里命中、高亮框跟着布局走，由 e2e/journeys/j01-first-open.spec.ts 的教程用例断言。
describe('工作区教程贴的元素', () => {
  it('每一步至少贴一个元素，选择器里的类名在界面代码里都有（改了类名这里红，卡片不会悄悄掉到窗口中间）', () => {
    const names = uiClassNames()
    for (const step of TOUR_STEPS) {
      expect(step.targets.length).toBeGreaterThan(0)
      for (const selector of step.targets)
        for (const [, name] of selector.matchAll(/\.([a-z0-9-]+)/g))
          expect(names, `${step.id}：${name}`).toContain(name)
    }
  })
})
