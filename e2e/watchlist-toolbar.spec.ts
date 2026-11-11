// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { expect, openAndConnect, test } from './journeys/app'

// 自选的工具条与列照 TradingView（#1744 第二部分，tradingview.com/chart 实操，2026-11-11）：面板头只有 联动点 · 列表名 ‖ 添加 · 设置；
// 默认列是 品种 · 最新价 · 涨跌 · 涨跌%；没有搜索框、没有 Σ 汇总行。热门榜与筛选收起来，但 ⋮ 菜单里还能用。
// 断言的是用户看得见的：按可见性与非零尺寸数工具条上的按钮，列头文字，计算样式里的颜色。

const watchlist = (page: Page) => page.getByRole('region', { name: /^自选/ })

/** 工具条上看得见（有尺寸、没被收进「»」）的按钮名。 */
async function visibleTools(panel: Locator): Promise<string[]> {
  return panel.locator('.kc-toolbar button, .kc-toolbar [role="button"]').evaluateAll((nodes) =>
    nodes.flatMap((node) => {
      const box = node.getBoundingClientRect()
      const style = getComputedStyle(node)
      if (box.width === 0 || box.height === 0 || style.visibility === 'hidden' || style.display === 'none') return []
      return [node.getAttribute('aria-label') ?? node.textContent?.trim() ?? '']
    }),
  )
}

test('J-watch-toolbar 新开的自选：工具条只有四样，列是 品种 / 最新价 / 涨跌 / 涨跌%，没有搜索框和 Σ 行', async ({
  page,
  lane,
}) => {
  void lane
  await openAndConnect(page)
  const panel = watchlist(page)
  await expect(panel.locator('.kc-wl-row').first()).toBeVisible()

  // 面板自己的 ⋮ 不算工具条上的工具；除它以外只有联动点、列表名、添加、设置。
  const tools = (await visibleTools(panel)).filter((name) => name !== '面板菜单')
  expect(tools).toHaveLength(4)
  expect(tools[0]).toMatch(/^联动组/)
  expect(tools[1]).toMatch(/^列表：/)
  expect(tools.slice(2)).toEqual(['添加品种', '设置'])
  for (const hidden of ['热门榜', '资产类', '交易所', '市场类型'])
    expect((await visibleTools(panel)).some((name) => name.includes(hidden))).toBe(false)

  // 默认是标准行（不带列头）：行里写品种、现价、涨跌额、涨跌%；列头在设置里切到表格视图时才有。
  await expect(panel.getByRole('columnheader')).toHaveCount(0)
  await expect(panel.locator('.kc-wl-row').first().locator('.kc-wl-card-last')).toBeVisible()
  await expect(panel.locator('.kc-wl-row').first().locator('.kc-wl-card-change span')).toHaveCount(2)
  await expect(panel.getByRole('textbox')).toHaveCount(0)
  await expect(panel.locator('.kc-wl-sum')).toHaveCount(0)
})

test('J-watch-toolbar 「涨跌」一格是带正负号的数，颜色跟同一行的「涨跌%」一致', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const row = watchlist(page).locator('.kc-wl-row').first()
  const cells = row.locator('.kc-wl-card-last, .kc-wl-card-change span')
  await expect(cells.nth(0)).not.toHaveText('—')
  const amount = (await cells.nth(1).textContent())!.trim()
  const percent = (await cells.nth(2).textContent())!.trim()
  expect(amount).toMatch(/^[+-]?[\d,]+(\.\d+)?$/)
  // 带符号：涨的有 +，跌的有 -（平的是 0，不带）。
  expect(amount.startsWith('+') || amount.startsWith('-') || parseFloat(amount.replace(/,/g, '')) === 0).toBe(true)
  expect(Math.sign(parseFloat(amount.replace(/,/g, '')))).toBe(Math.sign(parseFloat(percent)))
  const color = (cell: Locator) => cell.evaluate((node) => getComputedStyle(node).color)
  expect(await color(cells.nth(1))).toBe(await color(cells.nth(2)))
})

test('J-watch-toolbar 热门榜在列表名菜单里，筛选在 ⋮ 菜单里还能用；设置里打开「显示搜索框」后搜索框出现并能筛', async ({
  page,
  lane,
}) => {
  void lane
  await openAndConnect(page)
  const panel = watchlist(page)
  await expect(panel.locator('.kc-wl-row').nth(1)).toBeVisible()

  // 列表名菜单 → 热门榜…
  await panel.locator('.kc-wl-list-tool').click()
  await page.getByRole('menuitem', { name: '热门榜…' }).click()
  await expect(page.getByRole('dialog', { name: '热门榜' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '热门榜' })).toHaveCount(0)

  // ⋮ 菜单里收起的筛选还在。
  await panel.getByRole('button', { name: '面板菜单' }).click()
  const menu = page.getByRole('menu', { name: '面板菜单' })
  for (const name of ['资产类', '交易所', '市场类型']) await expect(menu.getByRole('menuitem', { name })).toBeVisible()
  await page.keyboard.press('Escape')

  // 设置里打开搜索框，能筛。
  await expect(panel.getByRole('textbox')).toHaveCount(0)
  await panel.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('menuitem', { name: '更多设置…' }).click()
  await page.getByRole('switch', { name: '显示搜索框' }).click()
  const search = panel.getByRole('textbox', { name: /里搜索/ })
  await expect(search).toBeVisible()
  const total = await panel.locator('.kc-wl-row').count()
  const ref = (await panel.locator('.kc-wl-row').nth(1).getAttribute('data-ref'))!
  await search.fill(ref.split('.')[0].slice(0, 5))
  await expect.poll(() => panel.locator('.kc-wl-row').count()).toBeLessThan(total)
  await expect(panel.locator(`.kc-wl-row[data-ref="${ref}"]`)).toBeVisible()
})

test('J-watch-toolbar 设置里有「分组方式」：选资产类，表里出现只读的组标题', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const panel = watchlist(page)
  await expect(panel.locator('.kc-wl-row').nth(1)).toBeVisible()
  await expect(panel.locator('.kc-wl-section')).toHaveCount(0)
  // 齿轮是不关的小菜单（照 TradingView 的 ··· 菜单）：分组方式是一组单选，点了菜单还开着。
  await panel.getByRole('button', { name: '设置', exact: true }).click()
  const menu = page.getByRole('menu', { name: '设置' })
  await expect(menu.getByRole('menuitemradio', { name: '自定义分组' })).toHaveAttribute('aria-checked', 'true')
  for (const name of ['不分组', '自定义分组', '资产类', '交易所'])
    await expect(menu.getByRole('menuitemradio', { name })).toBeVisible()
  await menu.getByRole('menuitemradio', { name: '资产类' }).click()
  await expect(menu).toBeVisible()
  await expect(panel.locator('.kc-wl-section.is-auto').first()).toBeVisible()
})

test('J-watch-toolbar 齿轮小菜单：表格视图开关、列勾选、图标、代码 / 名称，点了都不关', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const panel = watchlist(page)
  await expect(panel.locator('.kc-wl-row').nth(1)).toBeVisible()
  await panel.getByRole('button', { name: '设置', exact: true }).click()
  const menu = page.getByRole('menu', { name: '设置' })
  // 标准行：表格视图、分组方式、品种显示（各带小标题），没有列。图标与名称在标准行也能设。
  await expect(menu.getByRole('menuitemcheckbox', { name: '表格视图' })).toHaveAttribute('aria-checked', 'false')
  await expect(menu.getByRole('menuitemcheckbox', { name: '成交额' })).toHaveCount(0)
  for (const heading of ['分组方式', '品种显示'])
    await expect(menu.getByText(heading, { exact: true }).first()).toBeVisible()
  await menu.getByRole('menuitemradio', { name: '名称' }).click()
  await expect(panel.locator('.kc-wl-row').first().locator('.kc-wl-card-code b')).toContainText(' / ')
  await menu.getByRole('menuitemradio', { name: '代码' }).click()
  await expect(panel.locator('.kc-wl-row').first().locator('.kc-wl-card-code b')).not.toContainText(' / ')
  await menu.getByRole('menuitemcheckbox', { name: '表格视图' }).click()
  await expect(menu).toBeVisible()
  await expect(panel.getByRole('columnheader').first()).toBeVisible()
  // 勾上成交额：列头里多一列。
  const heads = await panel.getByRole('columnheader').count()
  await menu.getByRole('menuitemcheckbox', { name: '成交额' }).click()
  await expect(panel.getByRole('columnheader')).toHaveCount(heads + 1)
  // 图标：关掉后行里没有图标。
  await expect(panel.locator('.kc-wl-logo').first()).toBeVisible()
  await menu.getByRole('menuitemcheckbox', { name: '图标' }).click()
  await expect(panel.locator('.kc-wl-logo')).toHaveCount(0)
  // 名称：行里写「基础币 / 计价币」。
  await menu.getByRole('menuitemradio', { name: '名称' }).click()
  await expect(panel.locator('.kc-wl-row').first().locator('.kc-wl-pair-text b')).toContainText(' / ')
  await menu.getByRole('menuitemradio', { name: '代码' }).click()
  await expect(panel.locator('.kc-wl-row').first().locator('.kc-wl-pair-text b')).not.toContainText(' / ')
})

test('J-watch-add 品种搜索窗加品种：行亮一下并滚到可见；点已在列表里的品种去到它，折叠的分组先展开', async ({
  page,
  lane,
}) => {
  void lane
  await openAndConnect(page)
  const panel = watchlist(page)
  await expect(page.locator('.kc-wl-row').nth(1)).toBeVisible()
  await panel.getByRole('button', { name: '添加品种', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  // 先挂观察：亮只有 500 ms，轮询会错过。
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { foundSeen: seen })
    new MutationObserver(() => {
      for (const row of document.querySelectorAll<HTMLElement>('.kc-wl-row.is-found'))
        if (!seen.includes(row.dataset.ref!)) seen.push(row.dataset.ref!)
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true })
  })
  const before = await page.locator('.kc-wl-row').count()
  // 第一行没在列表里的品种：点整行加进去。
  await dialog.locator('.kc-ss-asset:not(:has(.is-added))').first().click()
  await expect(page.locator('.kc-wl-row')).toHaveCount(before + 1)
  await expect.poll(() => page.evaluate(() => (window as unknown as { foundSeen: string[] }).foundSeen.length)).toBe(1)
  await expect(page.locator('.kc-wl-row.is-found')).toHaveCount(0)
  // 点已在列表里的品种：去到它（行亮一下、被选中），窗口不关。
  await dialog.locator('.kc-ss-asset:has(.is-added)').first().click()
  await expect(page.locator('.kc-wl-row.is-found')).toHaveCount(1)
  await expect(page.locator('.kc-wl-row.is-selected')).toHaveCount(1)
  await expect(dialog).toBeVisible()
})
