import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, expectPanel, openPanel } from './support'

// 自选：一个放了四个模拟品种的列表，2026-10-08 03:00 UTC 这一刻的价格、24 小时涨跌与成交额。时间固定时模拟行情不动，画面每次一样；
// 闪烁那一条把时间往后拨几秒，等下一次推送。键盘、多选、排序、移除用 DOM 断言（测试台的宿主跟应用走同一个列表纯函数）。

const SIMS = ['SIM1USDT.P@sim', 'SIM2USDT.P@sim', 'SIM3USDT@sim', 'SIM4USDT@sim']
const list = (sort: unknown = null) => [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort }]
const rows = (page: Page) => page.locator('.kc-wl-row')

async function ready(page: Page) {
  await expect(rows(page)).toHaveCount(4)
  await expect(rows(page).first().locator('.kc-wl-num').first()).not.toHaveText('—')
}

test('watchlist', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: SIMS[1], group: 'A', watchlists: list(), height: 260 })
  await ready(page)
  await expect(page.locator('.kc-wl-row.is-opened')).toHaveAttribute('data-ref', SIMS[1])
  await expectPanel(page, 'watchlist.png')
})

test('watchlist-sorted-compact', async ({ page }) => {
  // 紧凑行距、按 24h 涨跌从大到小、持仓量与资金费率也打开（模拟市场没有，显示「—」，现货的资金费率悬停说只有永续有）。
  await openPanel(page, {
    kind: 'watchlist', symbol: null, group: 'A', watchlists: list({ column: 'change', descending: true }), height: 220,
    settings: { density: 'compact' },
    columns: ['symbol', 'price', 'change', 'volume', 'oi', 'funding'].map((id) => ({ id, visible: true, width: id === 'symbol' ? 160 : 90 })),
  })
  await ready(page)
  const changes = await rows(page).locator('.kc-wl-num:nth-child(3)').allTextContents()
  expect(changes.map(parseFloat)).toEqual([...changes.map(parseFloat)].sort((a, b) => b - a))
  await expect(page.getByRole('columnheader', { name: '24h 涨跌' })).toHaveAttribute('aria-sort', 'descending')
  await expect(rows(page).filter({ hasText: 'SIM3' }).locator('.kc-wl-num').last()).toHaveAttribute('title', '现货没有资金费率，只有永续有')
  await expectPanel(page, 'watchlist-sorted-compact.png')
})

test('watchlist-keyboard', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: list() })
  await ready(page)
  const grid = page.getByRole('grid')
  await grid.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveAttribute('data-ref', SIMS[1])
  await page.keyboard.press('End')
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveAttribute('data-ref', SIMS[3])
  // Shift 点选一段：从 SIM4 到 SIM2。
  await rows(page).nth(1).click({ modifiers: ['Shift'] })
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveCount(3)
  await grid.focus()
  await page.keyboard.press('Delete')
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toHaveAttribute('data-ref', SIMS[0])
  // 点列头排序：先从 A 到 Z，再反过来，第三下回到加进来的顺序。
  const header = page.getByRole('columnheader', { name: '品种' })
  await header.getByRole('button').click()
  await expect(header).toHaveAttribute('aria-sort', 'ascending')
  await header.getByRole('button').click()
  await expect(header).toHaveAttribute('aria-sort', 'descending')
  await header.getByRole('button').click()
  await expect(header).toHaveAttribute('aria-sort', 'none')
})

test('watchlist-flash', async ({ page }) => {
  // 时间往后拨：下一次推送价格变了，变了的价格闪一下（涨绿、跌红）。
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: list() })
  await ready(page)
  await expect(page.locator('.kc-wl-value[class*="is-flash"]')).toHaveCount(0)
  await page.clock.setFixedTime(FIXED_TIME + 7_000)
  await expect(page.locator('.kc-wl-value[class*="is-flash"]').first()).toBeVisible({ timeout: 5_000 })
})

test('watchlist-search', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: list() })
  await ready(page)
  await page.getByRole('textbox', { name: '在「主力」里搜索' }).fill('sim3')
  await expect(rows(page)).toHaveCount(1)
  await page.getByRole('textbox', { name: '在「主力」里搜索' }).fill('nothing')
  await expect(page.getByText('没有匹配的品种')).toBeVisible()
})

test('watchlist-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, connect: false, watchlists: list(), height: 260 })
  await expect(rows(page)).toHaveCount(4)
  await expect(page.getByText('没连数据源，价格都不显示。')).toBeVisible()
  await expectPanel(page, 'watchlist-disconnected.png')
})

test('watchlist-empty', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A' })
  await expect(page.getByText('「自选」还没有品种')).toBeVisible()
  await expectPanel(page, 'watchlist-empty.png')
})
