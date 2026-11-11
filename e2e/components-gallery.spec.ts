// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'

// 新组件层（#1774，shadcn 写法加 Tailwind）：在真浏览器里看用户看到的。测试页 e2e/harness/components.tsx 把件都摆在一页上。
// 要证明的三件事：Tailwind 的类真的生效、压得过我们没分层的旧样式（按钮不是浏览器的灰底）；颜色走的是主题的 token（换主题跟着变）；
// 任务清单的四种状态各有各的样子，收起展开真的收了。

test.use({ viewport: { width: 1100, height: 900 } })

const open = async (page: import('@playwright/test').Page, theme?: string) => {
  await page.goto(`/components.html${theme ? `?theme=${theme}` : ''}`)
  await page.locator('[data-slot="task-list"]').waitFor()
}
const by = (page: import('@playwright/test').Page, name: string) =>
  page.locator('header').getByRole('button', { name, exact: true })
const states = (page: import('@playwright/test').Page) =>
  page.locator('[data-slot="task"]').evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.state))

test('任务清单：四种状态各有样子，按钮推进后跟着变，收起展开真的收了', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await open(page)
  const list = page.locator('[data-slot="task-list"]')
  expect(await states(page)).toEqual(['done', 'done', 'running', 'pending', 'pending'])
  await expect(list.getByRole('button', { name: /任务/ })).toContainText('2/5')

  // 完成的：灰字加一道删除线，线只画在文字那么宽（不是整行），右边写结果。
  const done = list.locator('[data-state="done"]').first()
  const doneText = done.locator('span span').last()
  await expect(doneText).toHaveCSS('background-size', '100% 1px')
  const [textBox, rowBox] = [(await doneText.boundingBox())!, (await done.boundingBox())!]
  expect(textBox.width).toBeLessThan(rowBox.width * 0.75)
  await expect(done).toContainText('42 只')
  // 进行中的：文字上有流光（动画在跑、字本身透明、靠背景画出来），图标在转，右边是进度牌。
  const running = list.locator('[data-state="running"]')
  await expect(running.locator('span span').last()).toHaveCSS('animation-name', 'kc-shimmer')
  await expect(running.locator('span span').last()).toHaveCSS('color', 'rgba(0, 0, 0, 0)')
  await expect(running.locator('svg path')).toHaveCSS('animation-name', 'kc-spin')
  await expect(running).toContainText('40%')
  // 没开始的：只有一个空圈，没有动画。
  await expect(list.locator('[data-state="pending"]').first().locator('span span').last()).toHaveCSS(
    'animation-name',
    'none',
  )
  // 行高 32px，正文 14px（两档字里的大档）。
  expect(Math.round(rowBox.height)).toBe(32)
  await expect(doneText).toHaveCSS('font-size', '14px')

  // 下一步：第三项做完，第四项进行中，计数变 3/5。
  await by(page, '下一步').click()
  expect(await states(page)).toEqual(['done', 'done', 'done', 'running', 'pending'])
  await expect(list.getByRole('button', { name: /任务/ })).toContainText('3/5')
  // 这一步失败：状态是 failed，写出原因，原因用强调色。
  await by(page, '这一步失败').click()
  expect(await states(page)).toEqual(['done', 'done', 'done', 'failed', 'pending'])
  const failed = list.locator('[data-state="failed"]')
  await expect(failed).toContainText('数据源超时')
  // 读屏的人听得到每一项的状态。
  await expect(failed.locator('.sr-only')).toHaveText(/失败/)
  await by(page, '取消失败').click()

  // 收起：列表高度到 0，按钮说自己收起了；再点展开，回到五行。
  const trigger = list.getByRole('button', { name: /任务/ })
  const items = list.locator('[data-slot="task-list-items"]')
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(async () => (await items.boundingBox())!.height).toBe(0)
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(async () => Math.round((await items.boundingBox())!.height)).toBe(168)
  expect(errors).toEqual([])
})

test('基础件：类压得过旧样式，页签、菜单、对话框、开关都真的能用', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await open(page)
  // 「主要」是强调色的实心钮，「幽灵」没有底色：都不是浏览器原生按钮的灰底（不引 preflight 时补的那几条重置在起作用）。
  const primary = page.getByRole('button', { name: '主要', exact: true })
  const ghost = page.getByRole('button', { name: '幽灵', exact: true })
  await expect(primary).toHaveCSS('background-color', 'rgb(217, 119, 87)')
  await expect(ghost).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(primary).toHaveCSS('border-top-width', '0px')

  // 页签：点「成交额榜」，它被选中，表格第一行换成另一只票。
  const first = () => page.locator('[role="tabpanel"]:not([hidden]) td').first()
  await expect(first()).toHaveText('贵州茅台')
  await page.getByRole('tab', { name: '成交额榜' }).click()
  await expect(page.getByRole('tab', { name: '成交额榜' })).toHaveAttribute('aria-selected', 'true')
  await expect(first()).toHaveText('宁德时代')

  // 下拉菜单：打开，勾掉「显示成交额列」，表格少一列。
  const cells = () => page.locator('[role="tabpanel"]:not([hidden]) tr').first().locator('td')
  await expect(cells()).toHaveCount(4)
  await page.getByRole('button', { name: '更多' }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  // 浮层的底色是主题的 token，不是透明。
  await expect(menu).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await menu.getByRole('menuitemcheckbox', { name: '显示成交额列' }).click()
  await expect(cells()).toHaveCount(3)

  // 对话框：打开有标题，取消后关掉。
  await page.getByRole('button', { name: '对话框' }).click()
  const dialog = page.getByRole('dialog', { name: '恢复默认布局' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toHaveCount(0)

  // 开关：点了从开变关。
  const toggle = page.getByRole('switch')
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  expect(errors).toEqual([])
})

test('颜色走主题的 token：Console 下强调色是橙、底是暖黑，跟 Graphite 不一样', async ({ page }) => {
  await open(page, 'console')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'console')
  await expect(page.getByRole('button', { name: '主要', exact: true })).toHaveCSS(
    'background-color',
    'rgb(255, 106, 31)',
  )
  await expect(page.locator('[data-slot="task-list"]')).toHaveCSS('background-color', 'rgb(20, 19, 17)')
  await open(page)
  await expect(page.locator('[data-slot="task-list"]')).toHaveCSS('background-color', 'rgb(7, 7, 7)')
})
