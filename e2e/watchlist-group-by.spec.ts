// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 自选设置里的「分组方式」（#1744 第三部分，tradingview.com/chart 实操，2026-11-11）：不分组、自定义分组（列表里自己建的分组）、资产类、交易所。
// 资产类与交易所的组标题由程序算出来：只读，不能折叠，也不能手动排顺序。断言的是表里看得见的标题行、行的先后和点了以后的变化。

const CRYPTO = ['SIM1USDT-PERP.SIM', 'SIM3USDT.SIM']
const STOCK = '605990.XSHG'
const lists = [
  {
    id: 'w-main',
    name: '主力',
    items: [
      { type: 'symbol', ref: CRYPTO[0] },
      { type: 'symbol', ref: STOCK },
      { type: 'section', id: 's-mine', name: '我的组', collapsed: false },
      { type: 'symbol', ref: CRYPTO[1] },
    ],
    sort: null,
  },
]
const rows = (page: Page) => page.locator('.kc-wl-row')
const refs = (page: Page) => rows(page).evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.ref))
const headers = (page: Page) => page.locator('.kc-wl-section')

async function open(page: Page, groupBy?: string) {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: lists,
    height: 420,
    toolbar: true,
    settings: groupBy ? { groupBy } : {},
  })
  await expect(rows(page)).toHaveCount(3)
}

test('watchlist-group-by 默认是自定义分组：列表里自己建的分组照常显示', async ({ page }) => {
  await open(page)
  await expect(headers(page)).toHaveCount(1)
  await expect(headers(page)).toContainText('我的组')
  await expect(headers(page)).not.toHaveClass(/is-auto/)
})

test('watchlist-group-by 不分组：自己建的分组标题藏起来，品种按列表里的先后排成一片', async ({ page }) => {
  await open(page, 'none')
  await expect(headers(page)).toHaveCount(0)
  await expect.poll(() => refs(page)).toEqual([CRYPTO[0], STOCK, CRYPTO[1]])
})

test('watchlist-group-by 按资产类：只读标题行分开加密与股票，点标题不折叠', async ({ page }) => {
  await open(page, 'assetClass')
  await expect(headers(page)).toHaveCount(2)
  await expect(headers(page).first()).toHaveClass(/is-auto/)
  // 加密两个在一组、股票一个在另一组：先后按组排。
  await expect.poll(() => refs(page)).toEqual([CRYPTO[0], CRYPTO[1], STOCK])
  await expect(headers(page).first().locator('.kc-wl-section-count')).toContainText('2')
  await expect(headers(page).nth(1).locator('.kc-wl-section-count')).toContainText('1')
  // 只读：没有折叠钮，点标题行行数不变；自己建的「我的组」不在。
  await expect(headers(page).first().getByRole('button')).toHaveCount(0)
  await headers(page).first().click()
  await expect(rows(page)).toHaveCount(3)
  await expect(page.getByText('我的组')).toHaveCount(0)
})

test('watchlist-group-by 按交易所：每个交易所一个标题；分组里不能手动排顺序，说明为什么', async ({ page }) => {
  await open(page, 'venue')
  await expect(headers(page)).toHaveCount(2)
  await expect.poll(() => refs(page)).toEqual([CRYPTO[0], CRYPTO[1], STOCK])
  await page.getByRole('grid').focus()
  await rows(page).first().click()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.locator('.kc-wl-message')).toContainText('不能手动排顺序')
  await expect.poll(() => refs(page)).toEqual([CRYPTO[0], CRYPTO[1], STOCK])
})
