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
      expect(groups[2]).toEqual(['重命名…', '替换面板', '添加面板', '克隆面板', '移到左边', '移到右边'])
      expect(groups[3]).toEqual(['最大化', '在新窗口中打开', '在新标签页中打开'])
      expect(groups[4]).toEqual(['关闭', '关闭其他', '关闭所有'])
    })
  }
})

test('在工具条的空白处右键也是同一个面板菜单', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const pane = PANES[0][1](page)
  // 标题栏 32 高、工具 28 高（#1928）：空白只剩上下各 2px，点在最上面那一条。
  await pane.getByRole('toolbar', { name: '面板工具条' }).click({ button: 'right', position: { x: 4, y: 1 } })
  await expect(page.getByRole('menu', { name: '面板菜单' }).getByRole('menuitem', { name: '重命名…' })).toBeVisible()
})

test('右键落在工具条的输入框和按钮上，不弹面板菜单（输入框留着浏览器自带的右键菜单）', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const bar = PANES[0][1](page).getByRole('toolbar', { name: '面板工具条' })
  const menu = page.getByRole('menu', { name: '面板菜单' })
  // 默认工具条里没有输入框，往一个工具槽里塞一个，证明落在输入框上的右键不冒泡到头部菜单。
  await bar
    .locator('.kc-tool-slot')
    .first()
    .evaluate((slot) => {
      const input = document.createElement('input')
      input.setAttribute('aria-label', '探针输入框')
      slot.append(input)
    })
  await bar.getByRole('textbox', { name: '探针输入框' }).click({ button: 'right' })
  await expect(menu).toHaveCount(0)
  await bar.getByRole('button').first().click({ button: 'right' })
  await expect(menu).toHaveCount(0)
  // 空白处照旧是面板菜单（上一条测试），这里确认拦的不是整条工具条
  await bar.click({ button: 'right', position: { x: 4, y: 1 } })
  await expect(menu).toBeVisible()
})

test('只剩一格时，关闭其他、移到左边、移到右边置灰', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const header = PANES[1][1](page)
  const menu = page.getByRole('menu', { name: '面板菜单' })
  const item = (name: string) => menu.getByRole('menuitem', { name, exact: true })
  await header.locator('.kc-pane-actions').click({ button: 'right' })
  await expect(item('关闭其他')).not.toHaveAttribute('aria-disabled', 'true')
  await expect(item('移到左边').or(item('移到右边')).first()).toBeVisible()
  await item('关闭其他').click()
  await expect(page.locator('.kc-pane-actions')).toHaveCount(1)
  await page.locator('.kc-pane-actions').click({ button: 'right' })
  for (const name of ['关闭其他', '移到左边', '移到右边'])
    await expect(item(name)).toHaveAttribute('aria-disabled', 'true')
})

test('替换面板打开带搜索的目录，点一项换掉这一格；克隆面板多出一格', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const pane = PANES[1][1](page)
  await pane.locator('.kc-pane-actions').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: '面板菜单' })
  await menu.getByRole('menuitem', { name: '替换面板' }).hover()
  const list = page.getByRole('menu', { name: '替换面板' })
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
  // 一下 Esc 就关（菜单开着时焦点在弹层里，不被表格的「Esc 清选择」截走）
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)

  // 市场深度的梯子（画在画布上）：面板级的克隆、回到中间、清空主动买卖不在内容区右键里，末尾只留设置…
  const dom = PANES[2][1](page)
  await dom.locator('.kc-dom').click({ button: 'right', position: { x: 60, y: 120 } })
  const ladder = await outline(page.getByRole('menu', { name: '市场深度菜单' }))
  expect(ladder.at(-1)).toBe('设置…')
  expect(ladder).not.toContain('克隆面板')
  expect(ladder).not.toContain('回到中间')
  expect(ladder).not.toContain('清空主动买卖')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu', { name: '市场深度菜单' })).toHaveCount(0)

  // 图表画布上的右键同样一下 Esc 就关
  await chart(page).click({ button: 'right', position: { x: 200, y: 150 } })
  const canvasMenu = page.getByRole('menu').last()
  await expect(canvasMenu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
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

  // 按下去有手感：:active 时弹簧缩到 0.92。真按下时菜单随即打开、:active 几十毫秒就松掉，轮询抓不稳，
  // 所以用 CDP 把 :active 钉住，读弹簧落定后的缩放；松开（取消钉住）后回到 1。
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.kc-menu-trigger' })
  const scale = () => logo.evaluate((node) => new DOMMatrix(getComputedStyle(node).transform).a)
  await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] })
  await expect.poll(scale).toBeCloseTo(0.92, 2)
  await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
  await expect.poll(scale).toBeCloseTo(1, 2)

  await logo.hover()
  await page.mouse.down()
  await page.mouse.up()
  await expect(page.getByRole('menu', { name: '主菜单' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu', { name: '主菜单' })).toHaveCount(0)
  await expect.poll(() => logo.evaluate((node) => new DOMMatrix(getComputedStyle(node).transform).a)).toBeCloseTo(1, 2)

  await logo.click()
  await expect(page.getByRole('menu', { name: '主菜单' })).toBeVisible()
  // 菜单开着时斜杠保持亮（鼠标移开也一样）
  await page.mouse.move(700, 700)
  await expect(page.getByRole('menu', { name: '主菜单' })).toBeVisible()
  await expect.poll(() => SLASH(page).evaluate((node) => getComputedStyle(node).color)).toBe(orange)
})
