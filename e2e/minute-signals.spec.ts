// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openPanel } from './support'

// 分钟信号（#3043，TSP G03 / G04）：车道拨到 2026-10-22（周四）15:30，模拟源给「模拟沪主板」最近 5 个交易日的一分钟 K（同图表的 K 线）。
// 断言用户看得见的：今天页的读数四组写最后一根（15:00）、分时小图画出了价线（path 有长度）、表有 240 行、比昨收按涨跌色；
// 回放页手填两只（默认条件 1 分钟放量比 ≥ 3 倍、最近 5 个交易日），点「回放」后触发列表有行、依据一句带阈值、覆盖两只 × 5 天都算了、能导出 CSV；
// 点一行触发：面板发出换品种与 showRange（图表跳到那一分钟）。

const AFTER_CLOSE = Date.parse('2026-10-22T15:30:00+08:00')

test('minute-signals', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: '605990.XSHG',
    width: 1100,
    height: 900,
    time: AFTER_CLOSE,
    settings: { tool: 'cn-minute-signals' },
    watchlists: [{ id: 'w-default', name: '自选', items: [{ type: 'symbol', ref: '605990.XSHG' }], sort: null }],
  })
  const tool = page.locator('.kc-ms')
  await expect(tool.locator('.kc-ms-asof')).toHaveText('2026-10-22 · 全天 240 根')
  await expect(tool.getByLabel('15:00 走完时的读数')).toBeVisible()
  // 比昨收的读数是带符号的百分数，按涨跌着色（或平盘不着色）。
  const vsPrev = tool.locator('.kc-ms-read dd').nth(2)
  await expect(vsPrev).toHaveText(/^([+−]\d+\.\d\d|0\.00)%$/)
  const color = await vsPrev.evaluate((node) => getComputedStyle(node).color)
  expect(color).not.toBe('rgba(0, 0, 0, 0)')
  // 价线画出来了：路径有长度、图有面积。
  const length = await tool.locator('.kc-ms-chart-price').evaluate((path) => (path as SVGPathElement).getTotalLength())
  expect(length).toBeGreaterThan(50)
  const box = await tool.locator('.kc-ms-chart-plot').boundingBox()
  expect(box?.height).toBeGreaterThan(80)
  await expect(tool.locator('.kc-ms-grid [data-row]').first()).toContainText('15:00')

  // 回放：手填两只（一只认不出的单列）。
  await page.getByRole('button', { name: '回放', exact: true }).first().click()
  await page.getByRole('button', { name: '手填', exact: true }).click()
  await page.getByLabel('代码，空格或逗号隔开').fill('605990 004998.XSHE xyz')
  await expect(tool.locator('.kc-ms-hint.is-warn')).toContainText('认不出：xyz')
  await page.getByRole('button', { name: '回放', exact: true }).last().click()
  const triggers = tool.locator('.kc-ms-triggers [data-row]')
  await expect(triggers.first()).toBeVisible({ timeout: 15_000 })
  // 依据格只写判定关系；带读数的完整一句在行的悬停里。
  await expect(triggers.first().locator('.kc-ms-basis')).toHaveText('≥ 3.00×')
  await expect(triggers.first()).toHaveAttribute('title', /^这一根 \d+\.\d\d× ≥ 3\.00×（前一根 /)
  await expect(tool.locator('.kc-ms-summary')).toContainText('回看到 2026-10-16')
  // 覆盖：两只 × 区间里的 5 个交易日，都在能回看的范围里。
  await expect(tool.locator('.kc-ms-cover-grid tbody tr')).toHaveCount(2)
  await expect(tool.locator('.kc-ms-cover-grid td.is-outOfRange')).toHaveCount(0)
  await expect(tool.locator('.kc-ms-cover-grid td.is-hit').first()).toBeVisible()
  // 导出 CSV：整张原表。
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 CSV' }).click()
  expect((await download).suggestedFilename()).toBe('minute-replay-volRatio1-gte-2026-10-16-2026-10-22.csv')
  // 点一行触发：面板发出换品种与 showRange，摆到那一分钟。
  const picked = (await triggers.first().locator('.kc-ms-sym code').textContent()) ?? ''
  await triggers.first().click()
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.panelHarness.actions.flatMap((action) =>
          action.type === 'showRange' ? [`${action.symbol} ${action.to - action.from}`] : [],
        ),
      ),
    )
    .toEqual([expect.stringMatching(new RegExp(`^${picked}\\.\\w+ 60000$`))])
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})
