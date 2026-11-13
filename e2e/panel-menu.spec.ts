// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { chart, expect, openAndConnect, test } from './journeys/app'

// 面板菜单与顶栏标志（#1839，用户 2026-11-13 定）：面板头的 ⋮ 与标题右键是同一个菜单（五组），内容区右键只放指着的对象的操作，
// 顶栏只剩 K/ 标志（悬停时斜杠亮到 signal-orange，点它开主菜单）。走完整界面，从全新浏览器起，经首屏连上模拟行情。

/** 菜单里从上到下的项名，分隔线写成 '|'（二级菜单的项在各自的弹层里，不在这里）。 */
const outline = (menu: Locator) =>
  menu.evaluate((element) =>
    Array.from(element.querySelectorAll('[role="menuitem"],[role="menuitemcheckbox"],[role="separator"]')).map(
      (node) => (node.getAttribute('role') === 'separator' ? '|' : (node.textContent ?? '').trim()),
    ),
  )

/** 默认工作区的三个格子（连上以后图表的标题是品种名，所以图表按画布找）。 */
const PANES: readonly (readonly [string, (page: Page) => Locator])[] = [
  ['图表', chart],
  ['自选', (page) => page.getByRole('region', { name: /^自选（窗格/ })],
  ['市场深度', (page) => page.getByRole('region', { name: /^市场深度/ })],
]

test('面板菜单：图表、自选、市场深度的 ⋮ 与标题右键内容一致，五组齐全', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  for (const [name, find] of PANES) {
    const pane = find(page)
    await test.step(name, async () => {
      await pane.locator('.kc-pane-actions').click({ button: 'right' })
      const context = page.getByRole('menu', { name: '面板菜单' })
      await expect(context).toBeVisible()
      const fromTitle = await outline(context)
      await page.keyboard.press('Escape')
      await expect(context).toHaveCount(0)

      await pane.getByRole('button', { name: '面板菜单', exact: true }).click()
      const more = page.getByRole('menu', { name: '面板菜单' })
      await expect(more).toBeVisible()
      const fromMore = await outline(more)
      await page.keyboard.press('Escape')
      await expect(more).toHaveCount(0)

      expect(fromMore).toEqual(fromTitle)
      const groups = fromTitle
        .join(',')
        .split(',|,')
        .map((group) => group.split(','))
      expect(groups).toHaveLength(5)
      expect(groups[0][0]).toBe('设置…')
      expect(groups[1]).toEqual(['联动组'])
      expect(groups[2]).toEqual(['重命名…', '替换面板…', '克隆面板', '移动'])
      expect(groups[3]).toEqual(['在新窗口中打开', '在新标签页中打开'])
      expect(groups[4]).toEqual(['关闭', '关闭其他', '关闭所有'])
    })
  }
})

test('在工具条的空白处右键也是同一个面板菜单', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const pane = PANES[0][1](page)
  await pane.getByRole('toolbar', { name: '面板工具条' }).click({ button: 'right', position: { x: 4, y: 4 } })
  await expect(page.getByRole('menu', { name: '面板菜单' }).getByRole('menuitem', { name: '重命名…' })).toBeVisible()
})

test('替换面板…打开带搜索的目录，点一项换掉这一格；克隆面板多出一格', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const pane = PANES[1][1](page)
  await pane.locator('.kc-pane-actions').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: '面板菜单' })
  await menu.getByRole('menuitem', { name: '替换面板…' }).hover()
  const list = page.getByRole('menu', { name: '替换面板…' })
  await expect(list).toBeVisible()
  await expect(page.getByLabel('搜索面板')).toBeFocused()
  await page.keyboard.type('提醒')
  await list
    .getByRole('menuitem', { name: /^提醒/ })
    .first()
    .click()
  await expect(page.getByRole('region', { name: /^提醒（窗格/ })).toBeVisible()

  const panes = page.locator('section.kc-pane')
  const before = await panes.count()
  await PANES[0][1](page).locator('.kc-pane-actions').click({ button: 'right' })
  await page.getByRole('menu', { name: '面板菜单' }).getByRole('menuitem', { name: '克隆面板' }).click()
  await expect(panes).toHaveCount(before + 1)
})

test('移动 › 里是移到左边 / 右边', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  await PANES[0][1](page).locator('.kc-pane-actions').click({ button: 'right' })
  await page.getByRole('menu', { name: '面板菜单' }).getByRole('menuitem', { name: '移动' }).hover()
  const move = page.getByRole('menu', { name: '移动' })
  await expect(move.getByRole('menuitem')).toHaveText(['移到左边', '移到右边'])
})

test('表格行右键里只有行的操作，没有复制 / 克隆面板', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const watchlist = PANES[1][1](page)
  await watchlist.getByRole('row').filter({ hasText: 'SIM2USDT' }).click({ button: 'right' })
  const menu = page.getByRole('menu').last()
  await expect(menu.getByRole('menuitem', { name: '在图上打开' })).toBeVisible()
  const names = await outline(menu)
  expect(names).not.toContain('克隆面板')
  expect(names).not.toContain('复制面板')
  expect(names).not.toContain('换品种…')
  await page.keyboard.press('Escape')

  // 市场深度的梯子（画在画布上）：面板级的克隆、回到中间、清空主动买卖不在内容区右键里，末尾只留设置…
  const dom = PANES[2][1](page)
  await dom.locator('.kc-dom').click({ button: 'right', position: { x: 60, y: 120 } })
  const ladder = await outline(page.getByRole('menu', { name: '市场深度菜单' }))
  expect(ladder.at(-1)).toBe('设置…')
  expect(ladder).not.toContain('克隆面板')
  expect(ladder).not.toContain('回到中间')
  expect(ladder).not.toContain('清空主动买卖')
})

const SLASH = (page: Page) => page.getByRole('button', { name: '打开菜单' }).locator('.kc-menu-slash')

test('顶栏只剩 K/ 标志：窄、悬停时斜杠亮到 signal-orange、点它开主菜单', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const logo = page.getByRole('button', { name: '打开菜单' })
  await expect(logo).toHaveText('K/')
  const box = (await logo.boundingBox())!
  expect(box.width).toBeGreaterThan(0)
  expect(box.width).toBeLessThanOrEqual(32)
  expect(box.height).toBeGreaterThan(0)
  await expect(page.getByText('菜单', { exact: true })).toHaveCount(0)

  const orange = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--signal-orange)'
    document.body.append(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return value
  })
  const resting = await SLASH(page).evaluate((node) => getComputedStyle(node).color)
  expect(resting).not.toBe(orange)
  await logo.hover()
  await expect.poll(() => SLASH(page).evaluate((node) => getComputedStyle(node).color)).toBe(orange)
  // K 不动
  const letter = await logo.locator('.kc-menu-mark').evaluate((node) => getComputedStyle(node).color)
  expect(letter).not.toBe(orange)

  await logo.click()
  await expect(page.getByRole('menu', { name: '主菜单' })).toBeVisible()
  // 菜单开着时斜杠保持亮（鼠标移开也一样）
  await page.mouse.move(700, 700)
  await expect(page.getByRole('menu', { name: '主菜单' })).toBeVisible()
  await expect.poll(() => SLASH(page).evaluate((node) => getComputedStyle(node).color)).toBe(orange)
})
