// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { querySimCnSnapshot } from '../packages/market/src/sim/cn-snapshot'
import { FIXED_TIME, SIM1, openPanel } from './support'

// 自选的热门榜（#464）：测试车道的模拟 A 股快照（cn.snapshot）和模拟涨停池（cn.limitUp）。
// 打开涨幅榜，第一行是快照里涨幅最大的品种；点它，同联动组的图换成它。对话框里选榜单、日内涨幅榜写缺开盘价。

const rows = (page: Page) => page.locator('.kc-wl-row')

async function openHot(page: Page, hot: string) {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    settings: { hot, layout: 'table' },
    toolbar: true,
    width: 560,
    height: 340,
    peer: { kind: 'chart', symbol: SIM1 },
  })
}

test('涨幅榜：第一行是涨幅最大的品种，点它同组的图换品种', async ({ page }) => {
  const snapshot = await querySimCnSnapshot({ now: () => FIXED_TIME }, {})
  const gainers = snapshot.rows
    .flatMap((row) => (typeof row.changePercent === 'number' && row.changePercent > 0 ? [row] : []))
    .sort((a, b) => (b.changePercent as number) - (a.changePercent as number))
  expect(gainers.length).toBeGreaterThan(1)

  await openHot(page, 'cn:gain')
  await expect(rows(page)).toHaveCount(gainers.length)
  await expect(rows(page).first()).toHaveAttribute('data-ref', String(gainers[0].symbol))
  // 看得见的：第一行写着最大的涨幅，整列从大到小。
  const changes = (await rows(page).locator('.kc-wl-num:nth-child(3)').allTextContents()).map(parseFloat)
  expect(changes).toEqual([...changes].sort((a, b) => b - a))
  expect(changes[0]).toBeCloseTo(gainers[0].changePercent as number, 1)

  // 不是自选列表：没有添加品种、没有筛选 chip；顶上一条写是哪个榜。
  await expect(page.getByRole('button', { name: '添加品种', exact: true })).toHaveCount(0)
  await expect(page.locator('.kc-hot-title b')).toHaveText('涨幅榜')

  await rows(page).first().click()
  const first = String(gainers[0].symbol)
  // 同组的那张图（#pane2）换成了它：图例写它的代码。
  await expect(page.locator('#pane2 .kc-legend-row.is-symbol')).toContainText(first.slice(0, first.lastIndexOf('.')), {
    timeout: 20_000,
  })
  expect(
    await page.evaluate(() => window.panelHarness.actions.flatMap((a) => (a.type === 'symbol' ? [a.symbol] : []))),
  ).toEqual([first])
  await expect(rows(page).first()).toHaveClass(/is-opened/)
})

test('对话框：选市场、交易所和榜单，打开后作为只读列表；换成别的列表就回到自选', async ({ page }) => {
  await openHot(page, '')
  // 工具条上的火苗默认收起：热门榜在列表名菜单里（照 TradingView 的收藏与热门榜）。
  await page.getByRole('button', { name: /^列表：/ }).click()
  await page.getByRole('menuitem', { name: '热门榜…' }).click()
  const dialog = page.getByRole('dialog', { name: '热门榜' })
  await expect(dialog.getByRole('button', { name: '沪' })).toHaveAttribute('aria-pressed', 'false')
  // A 股比加密多换手榜、涨停榜。
  for (const name of [
    '成交量排行',
    '涨幅榜',
    '跌幅榜',
    '日内涨幅榜',
    '日内跌幅榜',
    '跳空上涨榜',
    '跳空下跌榜',
    '换手榜',
    '涨停榜',
  ])
    await expect(dialog.getByRole('radio', { name, exact: true })).toBeVisible()
  await dialog.getByRole('radio', { name: '涨停榜', exact: true }).click()
  await expectDialogFor(page)
  await dialog.getByRole('button', { name: '打开' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.kc-hot-title b')).toHaveText('涨停榜')
  // 模拟涨停池里两只；连板多的在前。
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).first().locator('.kc-wl-num').last()).toHaveText(/\d+ 板/)

  // 日内涨幅榜：快照里没有开盘价，写缺什么，不放 0。
  await page.getByRole('button', { name: '换榜单…' }).click()
  await page.getByRole('radio', { name: '日内涨幅榜', exact: true }).click()
  await page.getByRole('button', { name: '打开' }).click()
  await expect(page.locator('#pane')).toContainText('「日内涨幅榜」要用开盘价，这个数据源没给。')
  await expect(rows(page)).toHaveCount(0)

  // 回到自选：列表和筛选 chip 回来。
  await page.getByRole('button', { name: '回到自选' }).click()
  await expect(page.locator('.kc-hot-title')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '添加品种', exact: true })).toBeVisible()
})

test('交易所药丸：只留选中的；模拟品种的交易所是 sim，选沪就一个都没有', async ({ page }) => {
  await openHot(page, 'cn:gain')
  await expect(rows(page).first()).toBeVisible()
  await page.getByRole('button', { name: '换榜单…' }).click()
  await page.getByRole('button', { name: '沪', exact: true }).click()
  await page.getByRole('button', { name: '打开' }).click()
  await expect(page.locator('#pane')).toContainText('「涨幅榜」现在没有品种')
})

/** 对话框里选了涨停榜（单选里只有它是选中的）。 */
async function expectDialogFor(page: Page) {
  await expect(page.getByRole('radio', { name: '涨停榜', exact: true })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('radio', { name: '涨幅榜', exact: true })).toHaveAttribute('aria-checked', 'false')
}
