// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openAndConnect, test } from './journeys/app'

// 品种详情照 TradingView 自选下面的 Symbol details 与 OpenTrader 的 WatchlistDetail.layout.md 的块次序：
// 头 · 名称与交易所 · 类型 · 现价 · 涨跌 · 市场状态 · 关键数据；数据源没给的块不放。断言的是用户看得见的文字与块的上下次序。

test('J-symbol-details 点自选一行：详情按块次序显示，关键数据有标题，没有数据的块不放', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const watchlist = page.getByRole('region', { name: /^自选/ })
  // 品种详情不在默认工作区里：从「新建 › 新面板」开一个，跟着那一格的联动组 A 走。
  await page.getByRole('tab', { name: /^市场深度/ }).click()
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await page.getByRole('menuitem', { name: '面板', exact: true }).hover()
  await page.getByRole('menuitem', { name: '品种详情', exact: true }).click()
  await watchlist.getByRole('row').filter({ hasText: 'SIM2USDT' }).click()
  const details = page.locator('.kc-sd')
  await expect(details.locator('.kc-sd-head strong')).toHaveText(/SIM2USDT/)
  await expect(details.locator('.kc-sd-last')).toHaveText(/\d/)
  // 模拟行情 7×24，市场状态是开盘
  await expect(details.locator('.kc-sd-state')).toHaveText('开盘')
  await expect(details.getByRole('heading', { name: '关键数据' })).toBeVisible()
  // 块的上下次序：头 → 名称 → 类型 → 现价 → 涨跌 → 市场状态 → 关键数据
  const tops = await details
    .locator('.kc-sd-head, .kc-sd-name, .kc-sd-meta, .kc-sd-price, .kc-sd-change, .kc-sd-state, .kc-sd-block')
    .evaluateAll((nodes) => nodes.map((node) => [node.className.split(' ')[0], node.getBoundingClientRect().top]))
  expect(tops.map(([name]) => name)).toEqual([
    'kc-sd-head',
    'kc-sd-name',
    'kc-sd-meta',
    'kc-sd-price',
    'kc-sd-change',
    'kc-sd-state',
    'kc-sd-block',
  ])
  expect(tops.map(([, top]) => top as number)).toEqual(tops.map(([, top]) => top as number).sort((a, b) => a - b))
  // 数据源没给的块不占位
  for (const missing of ['行业', '52 周', '各期表现', '公司简介'])
    await expect(details.getByText(missing)).toHaveCount(0)
})
