// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from './journeys/app'
import { openApp } from './enter-app'

// 版式：元素的包围盒要在容器之内（#1453）。读渲染出来的位置与尺寸，不看元素在不在。

test('连接窗：左栏的标题「连接管理」整个在窗内，左边不贴着窗的边框', async ({ page, lane }) => {
  void lane
  await openApp(page)
  await page.getByRole('button', { name: '全部连接…' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  // 窗升起时有动画：一次读完三个包围盒，等窗的宽度到位（不动了）再断言。
  const read = () =>
    page.evaluate(() => {
      const rect = (el: Element | null) => el!.getBoundingClientRect()
      const dlg = document.querySelector('[role="dialog"]')!
      const nav = dlg.querySelector('nav[aria-label="连接分类"]')
      const title = [...dlg.querySelectorAll('h2')].find((h) => h.textContent === '连接管理') ?? null
      const first = nav!.querySelector('button span')
      // 标题自己的方框连着内边距，量字占的那一块（用户看到的是字离边框多远）。
      const text = document.createRange()
      text.selectNodeContents(title!)
      const [d, n, t, f] = [rect(dlg), rect(nav), text.getBoundingClientRect(), rect(first)]
      return {
        d: { x: d.x, y: d.y, w: d.width },
        n: { x: n.x, r: n.right },
        t: { x: t.x, y: t.y, r: t.right, b: t.bottom },
        f: { y: f.y },
      }
    })
  await expect.poll(async () => Math.round((await read()).d.w)).toBe(800)
  const { d, n, t, f } = await read()
  expect(t.x, '标题离窗的左边框至少 8px').toBeGreaterThanOrEqual(d.x + 8)
  expect(t.r, '标题在左栏之内').toBeLessThanOrEqual(n.r)
  expect(t.y, '标题在窗之内').toBeGreaterThanOrEqual(d.y)
  expect(t.b, '标题在第一项上面').toBeLessThanOrEqual(f.y)
})

test('空格子的「选择一个面板」菜单：整个在窗口里，顶端不贴到窗口边缘，搜索框在顶上、滚到底最后一项也看得到', async ({
  page,
  lane,
}) => {
  void lane
  await page.setViewportSize({ width: 1600, height: 900 })
  await openApp(page)
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: '新标签' }).click()
  await page.getByRole('button', { name: '选择一个面板' }).first().click()
  const popup = page.getByRole('menu', { name: '选择一个面板' })
  await expect(popup).toBeVisible()
  // 弹层（k-pop）是 menu 的外层容器（role=presentation，搜索框与 menu 并列在里面）：整张列表比它高，它封顶在窗口内、自己滚。
  const pop = page.locator('[data-slot="dropdown-menu-content"]')
  const box = (await pop.boundingBox())!
  expect(box.y, '菜单顶端在窗口里').toBeGreaterThanOrEqual(0)
  expect(box.y + box.height, '菜单底端在窗口里').toBeLessThanOrEqual(900)
  // 平铺的目录有三四十项，高度封顶在窗口内、在弹层里滚（#1832）：搜索框钉在顶上，滚到底最后一项也看得到。
  await expect(pop.getByLabel('搜索面板')).toBeInViewport()
  const items = popup.getByRole('menuitem')
  await items.last().scrollIntoViewIfNeeded()
  await expect(items.last()).toBeInViewport()
})
