import { expect, test } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { emptyWorkspaceState, serializeWorkspaceState } from '../src/workspace/model'

// 键盘基础（#476）：跳到主内容、分割条键盘恢复默认、页面标题带工作区名。走完整界面（playwright.config.ts 的第三个 webServer），没有截图。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

const ARCHIVE_KEY = 'katana.console.workspace.v1'

// 两个空格子的存档（一条分割线），跟 multi-window.spec.ts 一样；只在还没有存档时放。
test.beforeEach(async ({ context }) => {
  await context.addInitScript(
    ([key, raw]) => {
      if (location.protocol !== 'http:') return
      if (localStorage.getItem(key) === null) localStorage.setItem(key, raw)
    },
    [ARCHIVE_KEY, serializeWorkspaceState(emptyWorkspaceState())] as const,
  )
})

test('Tab 第一下出现「跳到主内容」，回车后焦点到主区域', async ({ page }) => {
  await page.goto('/')
  const main = page.getByRole('main')
  await expect(main).toBeVisible()
  await page.keyboard.press('Tab')
  const link = page.getByRole('link', { name: '跳到主内容' })
  await expect(link).toBeFocused()
  // 用户看得见：落在屏内、有尺寸
  const box = await link.boundingBox()
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.width).toBeGreaterThan(40)
  expect(box!.height).toBeGreaterThan(10)
  await page.keyboard.press('Enter')
  await expect(main).toBeFocused()
  // 没改路由
  expect(page.url()).not.toContain('#kc-main')
})

test('分割条拖动后，聚焦按 Enter 恢复默认位置（等价于双击）', async ({ page }) => {
  await page.goto('/')
  const splitter = page.getByRole('separator').first()
  await expect(splitter).toBeVisible()
  const start = (await splitter.boundingBox())!
  const centerY = start.y + start.height / 2
  await page.mouse.move(start.x + start.width / 2, centerY)
  await page.mouse.down()
  await page.mouse.move(start.x + 200, centerY, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => Math.abs((await splitter.boundingBox())!.x - start.x)).toBeGreaterThan(100)
  await splitter.focus()
  await page.keyboard.press('Enter')
  await expect.poll(async () => Math.abs((await splitter.boundingBox())!.x - start.x)).toBeLessThan(2)
})

test('没聚焦时「跳到主内容」在屏外', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('main')).toBeVisible()
  const box = await page.getByRole('link', { name: '跳到主内容' }).boundingBox()
  expect(box!.y + box!.height).toBeLessThanOrEqual(0)
})
