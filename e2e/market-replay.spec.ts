import { expect, test } from '@playwright/test'
import { FIXED_TIME, expectPanel, openPanel } from './support'

// 市场回放（#132）：固定时刻 2026-10-08 03:00 UTC。回放从一小时前开始；page.clock 往前拨，回放时刻按速度跟着走。
// 面板与画家都跑在测试台的页面里，回放是同一个线程里的模块状态（跟应用里主线程一样；Worker 里的那一份由 main.tsx 发消息同步）。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR

test('market-replay', async ({ page }) => {
  await openPanel(page, { kind: 'marketReplay', symbol: null })
  // 默认一小时前，按分钟取整。
  await expect(page.getByLabel('起始时刻（UTC）')).toHaveValue('2026-10-08T02:00')
  await page.getByRole('group', { name: '回放速度' }).getByRole('button', { name: '×10' }).click()
  await page.getByRole('button', { name: '开始回放' }).click()
  const lcd = page.locator('.k-lcd .v')
  await expect(page.locator('#pane [role="status"]')).toHaveText('回放中 ×10')
  await expect(lcd).toHaveText('2026-10-08 02:00:00')
  // 墙上过 3 秒，×10 走 30 秒。
  await page.clock.setFixedTime(FIXED_TIME + 3_000)
  await expect(lcd).toHaveText('2026-10-08 02:00:30')
  await expect(page.getByRole('progressbar', { name: '回放进度' })).toHaveAttribute('aria-valuenow', '1')
  await expectPanel(page, 'market-replay.png')
  // 暂停：墙上再过 3 秒，回放时刻不动；换成 ×60 再放，接着暂停那一刻走。
  await page.getByRole('button', { name: '暂停' }).click()
  await page.clock.setFixedTime(FIXED_TIME + 6_000)
  await expect(page.locator('#pane [role="status"]')).toHaveText('已暂停')
  await page.waitForTimeout(400)
  await expect(lcd).toHaveText('2026-10-08 02:00:30')
  await page.getByRole('group', { name: '回放速度' }).getByRole('button', { name: '×60' }).click()
  await page.getByRole('button', { name: '播放' }).click()
  await page.clock.setFixedTime(FIXED_TIME + 7_000)
  await expect(lcd).toHaveText('2026-10-08 02:01:30')
  // 停止：回到选起始时刻的样子。
  await page.getByRole('button', { name: '停止' }).click()
  await expect(page.getByRole('button', { name: '开始回放' })).toBeVisible()
})

test('market-replay-start-check', async ({ page }) => {
  // 起始时刻要早于现在；不合法时「开始回放」点不了，说清原因。
  await openPanel(page, { kind: 'marketReplay', symbol: null })
  await page.getByLabel('起始时刻（UTC）').fill('2026-10-08T03:30')
  await expect(page.getByText('要早于现在')).toBeVisible()
  await expect(page.getByRole('button', { name: '开始回放' })).toBeDisabled()
})

test('market-replay-chart', async ({ page }) => {
  // 图表：回放开着时最后一根 K 线是回放时刻那一分钟，按速度往前长；停了回到现在。
  await openPanel(page, { kind: 'chart', settings: { timeframe: 'M1' } })
  const last = () =>
    page.evaluate(() => {
      const bars = window.panelHarness.chart()?.mainSeries().bars() ?? []
      return bars.length ? bars[bars.length - 1].time : null
    })
  await expect.poll(last, { timeout: 20_000 }).toBe(FIXED_TIME)
  await page.evaluate((start) => {
    window.panelHarness.replay(start, 10)
  }, START)
  await expect.poll(last, { timeout: 20_000 }).toBe(START)
  // 墙上过 6 秒，×10 走 60 秒：开了新的一根。
  await page.clock.setFixedTime(FIXED_TIME + 6_000)
  await expect.poll(last, { timeout: 5_000 }).toBe(START + 60_000)
  await page.evaluate(() => {
    window.panelHarness.replay(null)
  })
  await expect.poll(last, { timeout: 20_000 }).toBe(FIXED_TIME)
})

test('market-replay-tape', async ({ page }) => {
  // 画在 Worker 里的面板（测试台里在页面里）也按回放时刻：磁带的速率数的是回放时刻之前十秒的成交。
  // 要是按墙上时间数，一小时前的成交一笔都不算，速率是 0。
  await openPanel(page, { kind: 'smartTape' })
  const status = page.locator('.kc-canvas-table-status')
  await expect(status).toContainText('笔/秒')
  await page.evaluate((start) => {
    window.panelHarness.replay(start, 1)
  }, START)
  await expect
    .poll(async () => Number((await status.textContent())?.match(/([\d.]+) 笔\/秒/)?.[1] ?? 0), { timeout: 10_000 })
    .toBeGreaterThan(0)
})
