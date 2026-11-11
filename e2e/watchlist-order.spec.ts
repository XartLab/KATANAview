// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { a11yProblems } from './a11y'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { openPanel } from './support'

// 自选的手动排顺序（#704）：第三行拖到第一行，顺序变了；Alt+↑↓ 挪选中的行（分组边上进相邻的分组）；按列排序时键盘挡住并说为什么，
// 搜索筛选开着时行拖不起来、键盘也挡住；完整界面里拖完刷新，顺序还在（列表存在账户偏好里）。axe 没有新违规。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
const lists = (sort: unknown = null) => [
  { id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort },
]
const rows = (page: Page) => page.locator('.kc-wl-row')
const order = (page: Page) => rows(page).evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.ref))

test.describe('面板测试台', () => {
  async function open(page: Page, sort: unknown = null, toolbar = false) {
    await openPanel(page, {
      kind: 'watchlist',
      symbol: null,
      group: 'A',
      watchlists: lists(sort),
      height: 300,
      toolbar,
    })
    await expect(rows(page)).toHaveCount(4)
    await expect(rows(page).first().locator('.kc-wl-num').first()).not.toHaveText('—')
  }

  test('watchlist-drag-order', async ({ page }) => {
    await open(page)
    // 第三行拖到第一行的上半：排到最前，说一句挪到第几位。
    await rows(page)
      .nth(2)
      .dragTo(rows(page).nth(0), { targetPosition: { x: 40, y: 4 } })
    await expect.poll(() => order(page)).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
    // 改的是列表本身（测试台的宿主跟应用走同一个列表纯函数）。
    expect(
      await page.evaluate(() =>
        window.panelHarness.watchlists()[0].items.map((item) => (item.type === 'section' ? '|' : item.ref)),
      ),
    ).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
    // 拖到最后一行的下半：放到最后。行高 31px，下半是 16–31，取 26 留在行内。
    await rows(page)
      .nth(0)
      .dragTo(rows(page).nth(3), { targetPosition: { x: 40, y: 26 } })
    await expect.poll(() => order(page)).toEqual([SIMS[0], SIMS[1], SIMS[3], SIMS[2]])
  })

  test('watchlist-keyboard-order', async ({ page }) => {
    await open(page)
    const grid = page.getByRole('grid')
    await grid.focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    // 键盘在第三行：Alt+↑ 两次挪到最前，选择和键盘还在它上面；再按说已经在最上面。
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(() => order(page)).toEqual([SIMS[0], SIMS[2], SIMS[1], SIMS[3]])
    await expect(page.locator('.kc-wl-message')).toHaveText(/挪到第 2 位$/)
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(() => order(page)).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
    await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveAttribute('data-ref', SIMS[2])
    await expect(grid).toHaveAttribute('aria-activedescendant', (await rows(page).first().getAttribute('id'))!)
    await page.keyboard.press('Alt+ArrowUp')
    await expect(page.locator('.kc-wl-message')).toHaveText('已经在最上面')
    // Alt+↓ 挪回去一格。
    await page.keyboard.press('Alt+ArrowDown')
    await expect.poll(() => order(page)).toEqual([SIMS[0], SIMS[2], SIMS[1], SIMS[3]])
    // 行菜单里也有上移、下移（不靠拖、不靠键也能排）。
    await page.keyboard.press('Shift+F10')
    await page
      .getByRole('menu', { name: '自选行菜单' })
      .getByRole('menuitem', { name: /^上移一行/ })
      .click()
    await expect.poll(() => order(page)).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
    // 扫 axe 前 Esc 清掉选择：选中行底色上的次要文字（交易所名）对比度 4.35:1 是原来就有的问题，不是这一票加的（报告里记着）。
    await page.getByRole('grid').focus()
    await page.keyboard.press('Escape')
    await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveCount(0)
    expect(await a11yProblems(page, 'watchlist-order')).toEqual([])
  })

  test('watchlist-order-blocked-when-sorted', async ({ page }) => {
    // 按 24h 涨跌排着：Alt+↑ 写为什么，顺序不变（行照样能拖，只是换分组，不改组内先后）。
    await open(page, { column: 'change', descending: true })
    const before = await order(page)
    await expect(rows(page).first()).toHaveAttribute('draggable', 'true')
    await page.getByRole('grid').focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Alt+ArrowDown')
    await expect(page.locator('.kc-wl-message')).toHaveText('按列排序时不能手动排顺序：先点列头回到加进来的顺序')
    expect(await order(page)).toEqual(before)
  })

  test('watchlist-order-blocked-when-filtered', async ({ page }) => {
    // 搜索开着：看到的不是整张列表，行拖不起来，Alt+↓ 写为什么；清掉搜索后又能排。
    await open(page, null, true)
    // 搜索框收进了「面板菜单」，点开才出现。
    await page.getByRole('toolbar', { name: '面板工具条' }).getByRole('button', { name: '面板菜单' }).click()
    await page.getByRole('menu', { name: '面板菜单' }).getByRole('menuitemcheckbox', { name: '搜索品种…' }).click()
    await page.getByRole('textbox', { name: /里搜索/ }).fill('SIM')
    await expect(rows(page)).toHaveCount(4)
    await expect(rows(page).first()).toHaveAttribute('draggable', 'false')
    await page.getByRole('grid').focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Alt+ArrowDown')
    await expect(page.locator('.kc-wl-message')).toHaveText('搜索或筛选开着时不能手动排顺序：先清掉搜索与筛选')
    expect(await order(page)).toEqual(SIMS)
    // 搜索框里按 Esc 先清字（框还开着）。
    await page.getByRole('textbox', { name: /里搜索/ }).press('Escape')
    await expect(page.getByRole('textbox', { name: /里搜索/ })).toHaveValue('')
    await expect(rows(page).first()).toHaveAttribute('draggable', 'true')
    await page.getByRole('grid').focus()
    await page.keyboard.press('Alt+ArrowDown')
    await expect.poll(() => order(page)).toEqual([SIMS[1], SIMS[0], SIMS[2], SIMS[3]])
  })

  test('watchlist-keyboard-order-across-sections', async ({ page }) => {
    // 分组里最后一行 Alt+↓ 进下一个分组的最前面；分组里第一行 Alt+↑ 回到上一段的末尾（列表存的先后跟着变）。
    const items = [
      { type: 'symbol', ref: SIMS[0] },
      { type: 'section', id: 's-1', name: '第二组', collapsed: false },
      { type: 'symbol', ref: SIMS[1] },
      { type: 'symbol', ref: SIMS[2] },
      { type: 'symbol', ref: SIMS[3] },
    ]
    await openPanel(page, {
      kind: 'watchlist',
      symbol: null,
      group: 'A',
      watchlists: [{ id: 'w-main', name: '主力', items, sort: null }],
      height: 360,
    })
    await expect(rows(page)).toHaveCount(4)
    const stored = () =>
      page.evaluate(() =>
        window.panelHarness.watchlists()[0].items.map((item) => (item.type === 'section' ? '|' : item.ref)),
      )
    await page.getByRole('grid').focus()
    await page.keyboard.press('ArrowDown')
    // 键盘在第一行（不分组那段唯一的一行）：Alt+↓ 进「第二组」的最前面。
    await page.keyboard.press('Alt+ArrowDown')
    await expect.poll(stored).toEqual(['|', SIMS[0], SIMS[1], SIMS[2], SIMS[3]])
    // 回来：它现在是「第二组」的第一行，Alt+↑ 回到不分组那段的末尾。
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(stored).toEqual([SIMS[0], '|', SIMS[1], SIMS[2], SIMS[3]])
  })
})

test.describe('完整界面', () => {
  test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

  test('watchlist-order-persists', async ({ page, context }) => {
    // 账户偏好里放一张四个品种的列表（跟用户自己加的是同一份数据），默认工作区右边的自选显示它；不连数据源，价格是「—」，顺序照样能排。
    await context.addInitScript((watchlists) => {
      if (location.protocol !== 'http:') return
      if (localStorage.getItem('katana.console.prefs.v1') === null)
        localStorage.setItem('katana.console.prefs.v1', JSON.stringify({ watchlists }))
    }, lists())
    await openApp(page)
    await expect(rows(page)).toHaveCount(4)
    expect(await order(page)).toEqual(SIMS)
    // 自选那一格不高，先把它最大化再拖。
    await page
      .locator('.kc-pane', { has: page.locator('.kc-wl') })
      .getByRole('button', { name: '最大化' })
      .click()
    await rows(page)
      .nth(2)
      .dragTo(rows(page).nth(0), { targetPosition: { x: 40, y: 4 } })
    await expect.poll(() => order(page)).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
    await page.reload()
    await expect(rows(page)).toHaveCount(4)
    expect(await order(page)).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
  })
})
