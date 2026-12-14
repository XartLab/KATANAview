// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 列表名下拉对齐 TradingView 的列表菜单（#1735，2026-11-10 在 cn.tradingview.com 读的原文：制作副本、重命名、添加板块、清空列表、
// 创建新列表、上传列表、打开列表）。我们的下拉同时是列表切换器，所以条目在切换器下面。断言用户看到的菜单文字与操作后的结果。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM']
const lists = () => [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]
const rows = (page: Page) => page.locator('.kc-wl-row')

async function openMenu(page: Page) {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: lists(),
    width: 414,
    height: 300,
    toolbar: true,
  })
  await expect(rows(page)).toHaveCount(2)
  await page.getByRole('button', { name: /^列表：/ }).click()
}

test('列表名下拉有 制作副本 重命名 清空列表 新建列表 上传列表', async ({ page }) => {
  await openMenu(page)
  for (const label of ['添加分组', '制作副本', '重命名…', '清空列表…', '新建列表…', '上传列表…', '管理列表…']) {
    await expect(page.getByRole('menuitem', { name: label })).toBeVisible()
  }
})

test('制作副本：切到新列表，品种都在', async ({ page }) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: '制作副本' }).click()
  await expect(page.getByRole('button', { name: /^列表：/ })).toHaveAccessibleName('列表：主力 副本')
  await expect(rows(page)).toHaveCount(2)
})

test('重命名…：直接弹出当前列表的改名框', async ({ page }) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: '重命名…' }).click()
  const input = page.getByRole('textbox', { name: '新名字：主力' })
  await expect(input).toHaveValue('主力')
  await input.fill('核心')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '完成' }).click()
  await expect(page.getByRole('button', { name: /^列表：/ })).toHaveAccessibleName('列表：核心')
})

test('清空列表…：先确认，确认后品种清空', async ({ page }) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: '清空列表…' }).click()
  await expect(rows(page)).toHaveCount(2)
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /清空|确认/ })
    .last()
    .click()
  await page.getByRole('button', { name: '完成' }).click()
  await expect(rows(page)).toHaveCount(0)
})

// 「⋮」菜单的「商品显示」（照 TradingView 自选 ⋮ 菜单：Logo、商品、名称）：选「名称」，品种列写中文简称，不再是代码。
test('商品显示：名称让品种列写简称，Logo 开关去掉图标', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: [{ id: 'w-main', name: '主力', items: [{ type: 'symbol', ref: '004997.XSHE' }], sort: null }],
    width: 414,
    height: 300,
    toolbar: true,
  })
  const symbolCell = rows(page).first().locator('.kc-wl-symbol')
  await expect(symbolCell.locator('.kc-wl-pair-text b')).toHaveText('004997')
  await page.getByRole('button', { name: '面板菜单' }).click()
  await page.getByRole('menuitemcheckbox', { name: '名称', exact: true }).click()
  await expect(symbolCell.locator('.kc-wl-pair-text b')).not.toHaveText('004997')
  await expect(symbolCell.locator('.kc-wl-pair-text b')).toHaveText('ST模拟主板')
  await expect(symbolCell.locator('.kc-wl-logo')).toBeVisible()
  await page.getByRole('menuitemcheckbox', { name: '显示图标' }).click()
  await expect(symbolCell.locator('.kc-wl-logo')).toHaveCount(0)
})

// 悬停行尾的「×」（照 TradingView 自选）：指针不在行上看不见；停上去出现在行尾；点它移除这一行，不触发开图。
test('悬停行尾出现 ×，点它移除这一行', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists(), width: 414, height: 300 })
  await expect(rows(page)).toHaveCount(2)
  const first = rows(page).first()
  const remove = first.getByRole('button', { name: /^从列表移除/, includeHidden: true })
  await expect(remove).toBeHidden()
  await first.hover()
  await expect(remove).toBeVisible()
  const [row, button] = await Promise.all([first.boundingBox(), remove.boundingBox()])
  expect(button!.x + button!.width).toBeGreaterThan(row!.x + row!.width - 12)
  expect(button!.y).toBeGreaterThanOrEqual(row!.y)
  expect(button!.y + button!.height).toBeLessThanOrEqual(row!.y + row!.height)
  await remove.click()
  await expect(rows(page)).toHaveCount(1)
  await expect(page.locator('.kc-wl-row[data-ref="SIM1USDT-PERP.SIM"]')).toHaveCount(0)
})

// Alt+Enter 标记 / 取消标记（TradingView 自选右键菜单「标记/取消标记」旁写的键）：键盘所在的那一行画红旗，再按一次摘掉。
test('Alt+Enter 标记与取消标记键盘所在的行', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists(), width: 414, height: 300 })
  await expect(rows(page)).toHaveCount(2)
  await rows(page).first().click()
  await page.getByRole('grid').focus()
  await expect(rows(page).locator('.kc-wl-flag')).toHaveCount(0)
  await page.keyboard.press('Alt+Enter')
  await expect(rows(page).first().locator('.kc-wl-flag.is-flag-red')).toBeVisible()
  await expect(rows(page).locator('.kc-wl-flag')).toHaveCount(1)
  await page.keyboard.press('Alt+Enter')
  await expect(rows(page).locator('.kc-wl-flag')).toHaveCount(0)
})

// 「⋮」菜单的「分组」（照 TradingView 自选 GROUP BY：不分组、自定义、币种、品种类型、交易所）：币种分组按目录里的报价币种切开，
// 标题行写币种、带个数；点标题行折叠；这时手动排顺序被挡住。
test('分组：按币种分出 CNY 与 USDT 两组，折叠、改回不分组', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: [
      {
        id: 'w-main',
        name: '主力',
        items: ['SIM1USDT-PERP.SIM', '004997.XSHE', '004998.XSHE'].map((ref) => ({ type: 'symbol', ref })),
        sort: null,
      },
    ],
    width: 414,
    height: 300,
    toolbar: true,
  })
  const pick = async (label: string) => {
    const item = page.getByRole('menuitemcheckbox', { name: label, exact: true })
    if (!(await item.isVisible())) await page.getByRole('button', { name: '面板菜单' }).click()
    await item.click()
  }
  const sections = page.locator('.kc-wl-section')
  await expect(sections).toHaveCount(0)
  await pick('币种')
  await expect(sections).toHaveCount(2)
  await expect(sections.nth(0)).toContainText('CNY')
  await expect(sections.nth(1)).toContainText('USDT')
  await expect(rows(page)).toHaveCount(3)
  // 折叠 CNY：它的两行收起，USDT 的那行还在。
  await sections.nth(0).click()
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText('SIM1')
  await sections.nth(0).click()
  await expect(rows(page)).toHaveCount(3)
  // 交易所：SIM / XSHE 两组，按名字排。
  await pick('交易所')
  await expect(sections).toHaveCount(2)
  await expect(sections.nth(0)).toContainText('SIM')
  await expect(sections.nth(1)).toContainText('XSHE')
  await pick('不分组')
  await expect(sections).toHaveCount(0)
  await expect(rows(page)).toHaveCount(3)
})

// 分组标题行吸顶（照 TradingView 自选）：表滚下去以后，第一个分组的标题行仍停在列头正下方，不跟着滚走。
test('分组标题行滚动时吸在列头下面', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: [
      {
        id: 'w-main',
        name: '主力',
        items: [
          { type: 'section', id: 's1', name: '甲', collapsed: false },
          ...['SIM1USDT-PERP.SIM', '004997.XSHE', '004998.XSHE', '605990.XSHG'].map((ref) => ({ type: 'symbol', ref })),
          { type: 'section', id: 's2', name: '乙', collapsed: false },
          { type: 'symbol', ref: 'SIM3USDT.SIM' },
        ],
        sort: null,
      },
    ],
    width: 414,
    height: 170,
    toolbar: true,
  })
  const body = page.locator('.kc-wl-body')
  await body.evaluate((node) => node.scrollTo(0, node.scrollHeight))
  const place = await page.evaluate(() => {
    const top = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
    return { body: top('.kc-wl-body'), head: top('.kc-wl-head'), first: top('.kc-wl-section[data-section="s1"]') }
  })
  // 吸在列头下沿，且在可视区里；没有吸顶时它早滚到 body 上沿以外。
  expect(Math.abs(place.first.top - place.head.bottom)).toBeLessThan(1)
  expect(place.first.top).toBeGreaterThanOrEqual(place.body.top)
})

// 空格看下一个品种（TradingView 自选的 Space，#884）：键盘所在的行往下挪一行，同上下键。
test('空格把选中挪到下一行', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists(), width: 414, height: 300 })
  await expect(rows(page)).toHaveCount(2)
  await rows(page).first().click()
  await page.getByRole('grid').focus()
  await expect(rows(page).first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Space')
  await expect(rows(page).nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(rows(page).first()).toHaveAttribute('aria-selected', 'false')
})

const sectioned = () => [
  {
    id: 'w-main',
    name: '主力',
    items: [
      { type: 'section', id: 's1', name: '甲', collapsed: false },
      { type: 'symbol', ref: SIMS[0] },
      { type: 'symbol', ref: SIMS[1] },
    ],
    sort: null,
  },
]

// Shift+W 打开列表（TradingView 列表菜单里写的键）：打开自选列表窗。
test('Shift+W 打开自选列表窗', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists(), width: 414, height: 300 })
  await page.getByRole('grid').focus()
  await page.keyboard.press('Shift+W')
  await expect(page.getByRole('dialog', { name: '自选列表' })).toBeVisible()
})

// 删分组连同品种前先确认（#1060）：取消后分组和品种都在，确认后都没了。
test('删除分组和其中品种：先确认，取消不丢，确认才删', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: sectioned(),
    width: 414,
    height: 300,
  })
  await expect(rows(page)).toHaveCount(2)
  const remove = async () => {
    await page.locator('.kc-wl-section').click({ button: 'right' })
    await page.getByRole('menuitem', { name: /^删除分组和其中/ }).click()
  }
  await remove()
  await expect(page.getByRole('dialog', { name: '删除分组' })).toContainText('「甲」和其中 2 个品种')
  await page.getByRole('button', { name: '取消' }).click()
  await expect(rows(page)).toHaveCount(2)
  await expect(page.locator('.kc-wl-section')).toHaveCount(1)
  await remove()
  await page.getByRole('dialog', { name: '删除分组' }).getByRole('button', { name: '删除', exact: true }).click()
  await expect(rows(page)).toHaveCount(0)
  await expect(page.locator('.kc-wl-section')).toHaveCount(0)
})

// 分组标题行加底色、加粗，跟品种行分开（#1061）：算出来的底色不同、字重 ≥ 600。
test('分组标题行的底色跟品种行不同，组名加粗', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: sectioned(),
    width: 414,
    height: 300,
  })
  const style = await page.evaluate(() => {
    const of = (selector: string) => getComputedStyle(document.querySelector(selector)!)
    return {
      section: of('.kc-wl-section').backgroundColor,
      row: of('.kc-wl-row').backgroundColor,
      weight: Number(of('.kc-wl-section-name').fontWeight),
    }
  })
  expect(style.section).not.toBe(style.row)
  expect(style.section).not.toBe('rgba(0, 0, 0, 0)')
  expect(style.weight).toBeGreaterThanOrEqual(600)
})

// 分组整组挪（#1062）：标题行拖到另一个分组的上半，整组（标题加品种）跟着挪；菜单的「上移分组」「下移分组」是不靠拖的做法。
const twoSections = () => [
  {
    id: 'w-main',
    name: '主力',
    items: [
      { type: 'section', id: 's1', name: '甲', collapsed: false },
      { type: 'symbol', ref: SIMS[0] },
      { type: 'section', id: 's2', name: '乙', collapsed: false },
      { type: 'symbol', ref: SIMS[1] },
    ],
    sort: null,
  },
]
const layout = (page: Page) =>
  page
    .locator('.kc-wl-section, .kc-wl-row')
    .evaluateAll((nodes) =>
      nodes.map((node) =>
        node.classList.contains('kc-wl-section')
          ? `[${node.querySelector('.kc-wl-section-name')?.textContent}]`
          : ((node as HTMLElement).dataset.ref ?? ''),
      ),
    )

test('下移分组：整组（标题加品种）一起挪', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: twoSections(),
    width: 414,
    height: 300,
  })
  expect(await layout(page)).toEqual(['[甲]', SIMS[0], '[乙]', SIMS[1]])
  await page.locator('.kc-wl-section[data-section="s1"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '下移分组' }).click()
  await expect.poll(() => layout(page)).toEqual(['[乙]', SIMS[1], '[甲]', SIMS[0]])
})

test('拖分组标题行到另一个分组上半：整组挪到它前面', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: twoSections(),
    width: 414,
    height: 300,
  })
  await page
    .locator('.kc-wl-section[data-section="s2"]')
    .dragTo(page.locator('.kc-wl-section[data-section="s1"]'), { targetPosition: { x: 40, y: 3 } })
  await expect.poll(() => layout(page)).toEqual(['[乙]', SIMS[1], '[甲]', SIMS[0]])
})

test('「⋮」菜单平铺：分组、自定义列、商品显示各一节，勾选后菜单不关、列头跟着变', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: lists(),
    width: 414,
    height: 300,
    toolbar: true,
  })
  await page.getByRole('button', { name: '面板菜单' }).click()
  const menu = page.getByRole('menu')
  for (const title of ['分组', '自定义列', '商品显示'])
    await expect(menu.getByRole('group', { name: title })).toBeVisible()
  const header = page.getByRole('columnheader', { name: '24h 成交额' })
  await expect(header).toHaveCount(0)
  await menu.getByRole('menuitemcheckbox', { name: '24h 成交额' }).click()
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitemcheckbox', { name: '24h 成交额' })).toBeChecked()
  await expect(header).toBeVisible()
})

// 行右键菜单照 TradingView（2026-11-11 读自 cn.tradingview.com）：标记/取消标记加七色点、添加到其他列表、添加笔记、添加板块、添加商品代码。
test('行右键菜单：先是 TradingView 的几项，七色点点一下标记，再点同色摘掉', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists(), width: 414, height: 300 })
  await rows(page).first().click({ button: 'right' })
  const menu = page.getByRole('menu')
  await expect(menu.locator('.k-pop-swatches-label')).toContainText('标记/取消标记')
  await expect(menu.locator('.k-pop-swatch')).toHaveCount(7)
  const order = await menu.locator('[role="menuitem"]:not(.k-pop-swatch)').allTextContents()
  expect(order.slice(0, 4).map((text) => text.replace(/\s+/g, ' ').trim())).toEqual([
    expect.stringMatching(/^添加 .+ 到其他列表$/),
    expect.stringMatching(/^为 .+ 添加笔记$/),
    '添加板块',
    '添加商品代码',
  ])
  await menu.getByRole('menuitem', { name: '红旗' }).click()
  await expect(rows(page).first().locator('.kc-wl-flag.is-flag-red')).toBeVisible()
  await rows(page).first().click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: '红旗' })).toHaveClass(/is-active/)
  await page.getByRole('menuitem', { name: '红旗' }).click()
  await expect(rows(page).locator('.kc-wl-flag')).toHaveCount(0)
})

// 品种列照 TradingView：圆标加代码，不带市场类型字母（P / S）和圆标角上的交易所小标；交易所、类型在悬停提示里。
test('品种列没有 P 角标和交易所小标，悬停提示里有交易所与类型', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists(), width: 414, height: 300 })
  await expect(rows(page)).toHaveCount(2)
  const cell = rows(page).first().locator('.kc-wl-symbol')
  await expect(cell.locator('.kc-wl-logo')).toBeVisible()
  await expect(rows(page).locator('.kc-wl-type, .kc-wl-venue-mark')).toHaveCount(0)
  await expect(cell).toHaveAttribute('title', /永续/)
})
