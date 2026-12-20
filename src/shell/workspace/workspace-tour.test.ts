// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import type { StoragePort } from '../../workspace/model'
import { createConsoleController, PREFS_STORAGE_KEY } from '../../workspace/store'
import { TOUR_STEPS } from './workspace-tour'

// 工作区教程（#2290）：看过记在个人偏好里（跨工作区、跨窗口），卡片贴的元素在界面代码里真的有。

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

describe('工作区教程看过没有', () => {
  it('全新的偏好里没看过；记成看过以后存进个人偏好，换一个控制器（刷新、别的窗口）读到的也是看过', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    expect(controller.store.state.prefs.workspaceTourSeen).toBe(false)
    controller.setWorkspaceTourSeen(true)
    expect(controller.store.state.prefs.workspaceTourSeen).toBe(true)
    expect(JSON.parse(storage.getItem(PREFS_STORAGE_KEY) ?? '{}')).toMatchObject({ workspaceTourSeen: true })
    expect(createConsoleController(storage).store.state.prefs.workspaceTourSeen).toBe(true)
  })

  it('存档里不是 true 的一律当没看过', () => {
    const storage = memory()
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ workspaceTourSeen: 'yes' }))
    expect(createConsoleController(storage).store.state.prefs.workspaceTourSeen).toBe(false)
  })

  it('浏览器测试记成看过用的偏好键跟应用的一样（e2e/enter-app.ts 引不了 store.ts，照写了一份；键改了这里红，用例不会全被教程挡住）', () => {
    const helper = readFileSync(fileURLToPath(new URL('../../../e2e/enter-app.ts', import.meta.url)), 'utf8')
    expect(helper).toContain(`const PREFS_STORAGE_KEY = '${PREFS_STORAGE_KEY}'`)
  })
})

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
