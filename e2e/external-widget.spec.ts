// SPDX-License-Identifier: AGPL-3.0-only
import { openApp } from './enter-app'
import { addPanel, chart, expect, test } from './journeys/app'

// 外部小组件（决策记录 0040）：面板没打开就不向 TradingView 发任何请求，打开了才去取它的加载脚本。
// 请求一律由测试自己应答（空脚本），不连外网。

test('外部小组件没打开不发请求，打开后才取脚本', async ({ page }) => {
  const asked: string[] = []
  await page.context().route(/tradingview/, async (route) => {
    asked.push(route.request().url())
    await route.fulfill({ contentType: 'text/javascript', body: '' })
  })
  await openApp(page)
  await expect(chart(page)).toBeVisible()
  expect(asked).toEqual([])

  await addPanel(page, '外部小组件')
  await expect.poll(() => asked.length).toBeGreaterThan(0)
  expect(asked[0]).toContain('s3.tradingview.com/external-embedding/embed-widget-')
})
