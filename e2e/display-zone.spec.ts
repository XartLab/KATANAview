// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel } from './support'
import { fillDateTime } from './date-time-input'

// 全局显示时区（#193）：测试台把显示时区固定住（不给是 UTC，这里给 Asia/Shanghai 与 America/New_York），浏览器自己的时区是 UTC，
// 所以「跟着机器时区走」和「跟着显示时区走」在这里分得开。断言的都是用户看得到的字：数据窗口里的日期与时刻（跟十字线标签同一个写法）、
// 转到日期对话框里写明的时区、按这个时区写的日期落到哪一根柱、图自己单独设的时区、改全局时区后图上的字跟着变。
// 时间固定在 2026-10-08 03:03:30 UTC（周四）：最新一根 5 分钟柱的开盘是 03:00 UTC，上海 11:00，纽约（夏令时 UTC-4）前一天 23:00。

async function openChart(page: Page, settings: Record<string, unknown> = {}, displayZone = 'Asia/Shanghai') {
  await page.setViewportSize({ width: 1100, height: 600 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 900,
    height: 440,
    settings: { timeframe: 'M5', showDataWindow: true, ...settings },
    displayZone,
    time: FIXED_TIME + 210_000,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 30, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
}

/** 数据窗口顶上的日期与时间（没有十字线时是最新一根）：用户看到的字。 */
const windowStamp = async (page: Page) => {
  const rows = await page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('.kc-data-window .kc-dw-body > .kc-dw-rows .kc-dw-row')].map((row) => [
        row.querySelector('dt')!.textContent!,
        row.querySelector('dd')!.textContent!,
      ]),
    ),
  )
  return `${rows['日期']} ${rows['时间']}`
}

test('display-zone: 图随全局显示时区写时刻（上海 11:00），改成纽约立刻变（前一天 23:00，夏令时 UTC-4）', async ({
  page,
}) => {
  await openChart(page)
  expect(await page.evaluate(() => window.panelHarness.chart()!.options().timeZone)).toBe('Asia/Shanghai')
  await expect.poll(() => windowStamp(page)).toBe('周四 2026-10-08 11:00')
  // 浏览器自己的时区是 UTC：写成 03:00 就是错的（用了机器的钟）
  await page.evaluate(() => window.panelHarness.setDisplayZone('America/New_York'))
  await expect.poll(() => windowStamp(page)).toBe('周三 2026-10-07 23:00')
  await page.evaluate(() => window.panelHarness.setDisplayZone('utc'))
  await expect.poll(() => windowStamp(page)).toBe('周四 2026-10-08 03:00')
})

test('display-zone: 这张图单独设成 UTC，不跟全局（全局上海，别的图仍是上海）', async ({ page }) => {
  await openChart(page, { timezone: 'utc' })
  await expect.poll(() => windowStamp(page)).toBe('周四 2026-10-08 03:00')
  // 全局变了它也不动
  await page.evaluate(() => window.panelHarness.setDisplayZone('America/New_York'))
  await page.evaluate(() => window.panelHarness.settle())
  expect(await windowStamp(page)).toBe('周四 2026-10-08 03:00')
})

test('display-zone: 图设成「交易所」用品种所在交易所的时区，模拟市场是 UTC', async ({ page }) => {
  await openChart(page, { timezone: 'exchange' })
  await expect.poll(() => windowStamp(page)).toBe('周四 2026-10-08 03:00')
})

test('display-zone: 转到日期的输入按显示时区解读，对话框写明是哪个时区；落在对应的那一根上', async ({ page }) => {
  await openChart(page, { timeframe: 'H1' })
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Alt+g')
  const dialog = page.getByRole('dialog', { name: '转到日期' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Asia/Shanghai（UTC+8）')
  // 时区名只在输入框旁写一次，标题栏右上角不再重复
  await expect(dialog.locator('.k-dlg-meta')).toHaveCount(0)
  await page.evaluate(() => {
    const seen: (number | null)[] = []
    ;(window as unknown as { seen: typeof seen }).seen = seen
    window.panelHarness.chart()!.subscribeCrosshair((event) => seen.push(event.bar?.time ?? null))
  })
  // 上海 2026-08-15 20:30 = UTC 12:30，落在 12:00 UTC 那根小时线上
  await fillDateTime(dialog, '转到的日期', '2026-08-15')
  await fillDateTime(dialog, '转到的时刻', '20:30')
  await dialog.getByRole('button', { name: '转到', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { seen: number[] }).seen.at(-1))).toBe(
    Date.UTC(2026, 7, 15, 12),
  )
  expect(await windowStamp(page)).toBe('周六 2026-08-15 20:00')
})
