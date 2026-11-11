// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, openPanel, setTime } from './support'

// 自选：一个放了四个模拟品种的列表，2026-10-08 03:00 UTC 这一刻的价格、24 小时涨跌与成交额。时间固定时模拟行情不动，画面每次一样；
// 闪烁那一条把时间往后拨几秒，等下一次推送。键盘、多选、排序、移除用 DOM 断言（测试台的宿主跟应用走同一个列表纯函数）。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
const list = (sort: unknown = null) => [
  { id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort },
]
// 默认是标准行（两层卡片）；这个文件测的是表格行，所以每次都带 layout: 'table'。
const openTable = (page: Page, options: Parameters<typeof openPanel>[1]) =>
  openPanel(page, { ...options, settings: { layout: 'table', ...options.settings } })
const rows = (page: Page) => page.locator('.kc-wl-row')

async function ready(page: Page) {
  await expect(rows(page)).toHaveCount(4)
  await expect(rows(page).first().locator('.kc-wl-num').first()).not.toHaveText('—')
}

test('watchlist', async ({ page }) => {
  await openTable(page, { kind: 'watchlist', symbol: SIMS[1], group: 'A', watchlists: list(), height: 260 })
  await ready(page)
  await expect(page.locator('.kc-wl-row.is-opened')).toHaveAttribute('data-ref', SIMS[1])
})

test('watchlist-sorted-compact', async ({ page }) => {
  // 紧凑行距、点列头按 24h 涨跌从大到小排一次、持仓量与资金费率也打开（模拟市场没有，显示「—」，现货的资金费率悬停说只有永续有）。
  await openTable(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: list(),
    height: 220,
    width: 640,
    settings: { density: 'compact' },
    columns: ['symbol', 'price', 'changeAbs', 'change', 'volume', 'oi', 'funding'].map((id) => ({
      id,
      visible: id !== 'changeAbs',
      width: id === 'symbol' ? 160 : 90,
    })),
  })
  await ready(page)
  // 点一下「涨跌%」：数字列第一下是从大到小；排好的顺序存进列表（排序一次定序）。
  await page.getByRole('columnheader', { name: '涨跌%' }).getByRole('button').click()
  const changes = await rows(page).locator('.kc-wl-num:nth-child(3)').allTextContents()
  expect(changes.map(parseFloat)).toEqual(changes.map(parseFloat).sort((a, b) => b - a))
  await expect(page.getByRole('columnheader', { name: '涨跌%' })).toHaveAttribute('aria-sort', 'descending')
  await expect(rows(page).filter({ hasText: 'SIM3' }).locator('.kc-wl-num').last()).toHaveAttribute(
    'title',
    '现货没有资金费率，只有永续有',
  )
})

/** 面板最近一次换的品种（测试台照应用一样把它记成面板的品种）。 */
const opened = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness.actions.flatMap((action) => (action.type === 'symbol' ? [action.symbol] : [])),
  )

test('watchlist-keyboard', async ({ page }) => {
  await openTable(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: list() })
  await ready(page)
  const grid = page.getByRole('grid')
  await grid.focus()
  // 上下键移一行就在联动的图上打开；End 只跳过去，Enter 才打开。
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveAttribute('data-ref', SIMS[1])
  expect(await opened(page)).toEqual([SIMS[0], SIMS[1]])
  await page.keyboard.press('End')
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveAttribute('data-ref', SIMS[3])
  expect(await opened(page)).toEqual([SIMS[0], SIMS[1]])
  await page.keyboard.press('Enter')
  expect(await opened(page)).toEqual([SIMS[0], SIMS[1], SIMS[3]])
  // 单击也打开。
  await rows(page).nth(2).click()
  expect((await opened(page)).at(-1)).toBe(SIMS[2])
  // Shift 点选一段：从 SIM3 到 SIM2，不打开。
  await rows(page)
    .nth(1)
    .click({ modifiers: ['Shift'] })
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveCount(2)
  expect((await opened(page)).at(-1)).toBe(SIMS[2])
  await grid.focus()
  await page.keyboard.press('Delete')
  await expect(rows(page)).toHaveCount(2)
  await expect(page.locator('.kc-wl-message')).toHaveText('已从「主力」移除 2 个')
  expect(await rows(page).evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.ref))).toEqual([
    SIMS[0],
    SIMS[3],
  ])
  // 点列头排序：先从 A 到 Z，再反过来，第三下回到加进来的顺序。
  const header = page.getByRole('columnheader', { name: '品种' })
  const sortButton = header.getByRole('button', { name: '品种', exact: true })
  const order = () => rows(page).evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.ref))
  await sortButton.click()
  await expect(header).toHaveAttribute('aria-sort', 'ascending')
  await sortButton.click()
  await expect(header).toHaveAttribute('aria-sort', 'descending')
  expect(await order()).toEqual([SIMS[3], SIMS[0]].sort().reverse())
  await sortButton.click()
  await expect(header).toHaveAttribute('aria-sort', 'none')
  // 第三下回到排序前的顺序（自定义顺序）。
  expect(await order()).toEqual([SIMS[0], SIMS[3]])
})

test('watchlist-shift-range-from-opened', async ({ page }) => {
  // 打开时图上开着 SIM2：还没点过，Shift 点 SIM4 选的是 SIM2 到 SIM4。
  await openTable(page, { kind: 'watchlist', symbol: SIMS[1], group: 'A', watchlists: list() })
  await ready(page)
  await rows(page)
    .nth(3)
    .click({ modifiers: ['Shift'] })
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveCount(3)
})

test('watchlist-menus', async ({ page }) => {
  await openTable(page, {
    kind: 'watchlist',
    symbol: SIMS[1],
    group: 'A',
    watchlists: [
      ...list(),
      {
        id: 'w-full',
        name: '满了',
        items: Array.from({ length: 250 }, (_, i) => ({ type: 'symbol', ref: `X${i}.SIM` })),
        sort: null,
      },
    ],
    height: 300,
  })
  await ready(page)
  // 右键点在行下面的空白处：面板的菜单（就算键盘停在某一行上）。
  const box = (await page.getByRole('grid').boundingBox())!
  await page.mouse.click(box.x + 100, box.y + box.height - 10, { button: 'right' })
  await expect(page.getByRole('menu', { name: '自选菜单' })).toBeVisible()
  await page.keyboard.press('Escape')
  // Shift+F10：键盘所在那一行（图上开着的 SIM2）的行菜单。
  await page.getByRole('grid').focus()
  await page.keyboard.press('Shift+F10')
  const menu = page.getByRole('menu', { name: '自选行菜单' })
  await expect(menu).toBeVisible()
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveAttribute('data-ref', SIMS[1])
  // 加到放不下的列表：一个都不加，说一句（勾选框菜单，点了不关）。
  await menu.getByRole('menuitem', { name: /到自选$/ }).click()
  await page.getByRole('menuitemcheckbox', { name: '满了' }).click()
  await expect(page.locator('.kc-wl-message')).toHaveText('列表满了（最多 250 个）')
  await expect(rows(page)).toHaveCount(4)
})

test('watchlist-lists-dialog', async ({ page }) => {
  // 右键空白 → 管理列表：新建一个，面板换成它（空的）。
  await openTable(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: list(), height: 300 })
  await ready(page)
  const box = (await page.getByRole('grid').boundingBox())!
  await page.mouse.click(box.x + 100, box.y + box.height - 10, { button: 'right' })
  await page.getByRole('menuitem', { name: '管理列表…' }).click()
  await page.getByRole('textbox', { name: '新列表的名字' }).fill('观察')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: '已新建「观察」' })).toBeVisible()
  await page.getByRole('button', { name: '完成' }).click()
  await expect(page.getByText('「观察」还没有品种')).toBeVisible()
  // 空列表里的「添加品种…」打开品种搜索的加入模式，带上这个列表。
  await page.getByRole('button', { name: '添加品种…' }).click()
  const dialogs = await page.evaluate(() => window.panelHarness.dialogs)
  expect(dialogs).toEqual([{ type: 'instruments', mode: 'watchlist', list: expect.stringMatching(/^w-/) }])
})

test('watchlist-filter', async ({ page }) => {
  // 筛选 chip 记在面板设置里：只看现货。
  await openTable(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: list(),
    settings: { product: 'spot' },
  })
  await expect(rows(page)).toHaveCount(2)
  expect(await rows(page).evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.ref))).toEqual([
    SIMS[2],
    SIMS[3],
  ])
})

test('watchlist-flash', async ({ page }) => {
  // 时间往后拨：下一次推送价格变了，涨了的闪绿、跌了的闪红；闪完不留，筛掉再显示回来也不再闪。
  // 一闪只有 0.8 秒，轮询容易错过：先挂一个 MutationObserver，把出现过的闪烁连同当时的价格记下来。
  // 搜索框默认不显示，这条要用它筛：先在设置里打开。
  await openTable(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: list(), settings: { search: true } })
  await ready(page)
  const flashing = page.locator('.kc-wl-value[class*="is-flash"]')
  const prices = () =>
    rows(page).evaluateAll((items) =>
      Object.fromEntries(
        items.map((item) => [
          (item as HTMLElement).dataset.ref,
          Number(item.children[1].textContent!.replace(/,/g, '')),
        ]),
      ),
    )
  const before = await prices()
  await expect(flashing).toHaveCount(0)
  await page.evaluate(() => {
    const seen: { ref: string; up: boolean; price: number }[] = []
    Object.assign(window, { flashSeen: seen })
    new MutationObserver(() => {
      for (const value of document.querySelectorAll<HTMLElement>('.kc-wl-value[class*="is-flash"]')) {
        const ref = value.closest<HTMLElement>('.kc-wl-row')!.dataset.ref!
        if (!seen.some((item) => item.ref === ref))
          seen.push({
            ref,
            up: value.classList.contains('is-flash-up'),
            price: Number(value.textContent!.replace(/,/g, '')),
          })
      }
    }).observe(document.getElementById('pane')!, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class'],
    })
  })
  await setTime(page, FIXED_TIME + 7_000)
  const seen = () =>
    page.evaluate(() => (window as unknown as { flashSeen: { ref: string; up: boolean; price: number }[] }).flashSeen)
  await expect.poll(async () => (await seen()).length, { timeout: 5_000 }).toBeGreaterThan(0)
  for (const flash of await seen()) {
    if (flash.up) expect(flash.price).toBeGreaterThan(before[flash.ref])
    else expect(flash.price).toBeLessThan(before[flash.ref])
  }
  await expect(flashing).toHaveCount(0, { timeout: 3_000 })
  // 闪完以后，变了的尾数还留着颜色（照 TradingView 自选的现价：尾数按涨跌着色，留到下一次变动）。
  const tick = page.locator('.kc-wl-tick').first()
  await expect(tick).toBeVisible()
  await expect(tick).toHaveCSS('color', /^rgb/)
  expect(await tick.evaluate((node) => (node.parentElement!.textContent ?? '').endsWith(node.textContent!))).toBe(true)
  const count = (await seen()).length
  const search = page.getByRole('textbox', { name: '在「主力」里搜索' })
  await expect(search).toHaveCount(1)
  await search.fill('sim3')
  await search.fill('')
  await expect(rows(page)).toHaveCount(4)
  await page.waitForTimeout(300)
  await expect(flashing).toHaveCount(0)
  expect((await seen()).length).toBe(count)
})

test('watchlist-alerts', async ({ page }) => {
  // 有生效告警的行带铃铛和条数；刚触发的那一行亮一下；行菜单「添加告警…」在这个品种上建告警。
  const alert = (id: string, symbol: string, status = 'active') => ({
    id,
    symbol,
    condition: 'above',
    price: 1,
    repeat: 'once',
    status,
    createdAt: FIXED_TIME - 60_000,
    armedAt: FIXED_TIME - 60_000,
  })
  await openTable(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: list(),
    alerts: {
      alerts: [
        alert('a', SIMS[0]),
        alert('b', SIMS[0]),
        alert('c', SIMS[2], 'triggered'),
        alert('d', SIMS[3], 'stopped'),
      ],
      log: [{ id: 't', alert: 'c', symbol: SIMS[2], condition: 'above', price: 1, at: FIXED_TIME - 1_000, last: 1.1 }],
    },
  })
  await ready(page)
  await expect(rows(page).nth(0).locator('.kc-wl-bell')).toHaveText('2 条提醒')
  await expect(page.locator('.kc-wl-bell')).toHaveCount(1)
  // 亮一下是真的在放动画（不只是有个 class）。
  await expect(page.locator('.kc-wl-row.is-fired')).toHaveAttribute('data-ref', SIMS[2])
  await expect(page.locator('.kc-wl-row.is-fired')).toHaveCSS('animation-name', 'kc-wl-fired')
  await expect(rows(page).nth(0)).toHaveCSS('animation-name', 'none')
  await rows(page).nth(1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '添加提醒…' }).click()
  expect(await page.evaluate(() => window.panelHarness.dialogs)).toEqual([{ type: 'alert', symbol: SIMS[1] }])
})

test('watchlist-search', async ({ page }) => {
  // 搜索框默认不显示（照 TradingView 的面板头）：设置里「显示搜索框」打开才有。
  await openTable(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: list() })
  await ready(page)
  await expect(page.getByRole('textbox', { name: '在「主力」里搜索' })).toHaveCount(0)
  await openTable(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: list(),
    settings: { search: true },
  })
  await ready(page)
  await page.getByRole('textbox', { name: '在「主力」里搜索' }).fill('sim3')
  await expect(rows(page)).toHaveCount(1)
  await page.getByRole('textbox', { name: '在「主力」里搜索' }).fill('nothing')
  await expect(page.getByText('没有匹配的品种')).toBeVisible()
})

test('watchlist-disconnected', async ({ page }) => {
  await openTable(page, { kind: 'watchlist', symbol: null, connect: false, watchlists: list(), height: 260 })
  await expect(rows(page)).toHaveCount(4)
  await expect(page.getByText('没连数据源，价格都不显示。')).toBeVisible()
})

test('watchlist-empty', async ({ page }) => {
  await openTable(page, { kind: 'watchlist', symbol: null, group: 'A' })
  await expect(page.getByText('「自选」还没有品种')).toBeVisible()
})

test('watchlist-sort-flag-resize', async ({ page }) => {
  // 排序一次定序：点列头排好的顺序存在列表里；旗钮按旗标排（有旗的在前）；数值列右边缘拖一下改宽。
  await openTable(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: list(), height: 260 })
  await ready(page)
  const order = () => rows(page).evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.ref))
  // 给 SIM3 打红旗，再点旗钮：红旗的排最前，其余保持原来的先后；再点一下回到自定义顺序。
  await rows(page).filter({ hasText: 'SIM3' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '红旗' }).click()
  await page.getByRole('button', { name: '按旗标排序' }).click()
  expect(await order()).toEqual([SIMS[2], SIMS[0], SIMS[1], SIMS[3]])
  await page.getByRole('button', { name: '按旗标排序' }).click()
  expect(await order()).toEqual(SIMS)
  // 拖「最新价」列的右边缘：宽度变了，列头的格子比拖之前宽。
  const head = page.getByRole('columnheader', { name: '最新价' })
  const before = (await head.boundingBox())!.width
  const grip = head.getByRole('separator')
  const box = (await grip.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => (await head.boundingBox())!.width).toBeGreaterThan(before + 20)
})
