// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'
import { waitFrames } from './settle'

// 回放里时刻的时区（#253）：回放控制条的读数与回放交易面板里的时刻，都照图表时间轴的时区设置（本地 / UTC）写，两边对得上。
// 浏览器时区固定在东八区，本地与 UTC 差 8 小时：用户看到的两处文字必须是同一个时刻、同一个时区，并且等于手算的那个时区里的时刻
// （两个设置下手算值差 8 小时，所以「都对」不会是因为本地恰好等于 UTC）。

test.use({ timezoneId: 'Asia/Shanghai' })

const bar = (page: Page) => page.getByRole('toolbar', { name: '回放' })

async function startAt(page: Page, timezone: 'local' | 'utc') {
  await page.setViewportSize({ width: 1500, height: 760 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    settings: { timeframe: 'M1', timezone },
    toolbar: true,
    width: 760,
    height: 420,
    peer: { kind: 'replayTrading', settings: {} },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.locator('#pane').getByRole('button', { name: '回放', exact: true }).click()
  await expect(bar(page)).toBeVisible()
  const target = await page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars().at(-31)!.time)
  // 图稳下来（坐标连续几次一样）再点
  let last = ''
  let same = 0
  const point = () =>
    page.evaluate((time) => {
      const chart = window.panelHarness.chart()!
      const box = chart.element.getBoundingClientRect()
      return { x: box.left + chart.timeToCoordinate(time)!, y: box.top + 80 }
    }, target)
  await expect
    .poll(
      async () => {
        await waitFrames(page, 9)
        const next = JSON.stringify(await point())
        same = next === last ? same + 1 : 0
        last = next
        return same
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(4)
  const { x, y } = await point()
  await page.mouse.move(x, y)
  await page.mouse.click(x, y)
  await expect(bar(page).locator('.kc-replay-state [role="status"]')).toHaveText('已暂停')
  return target
}

/** 控制条上的回放时刻读数与它的标签。 */
const barClock = async (page: Page) => ({
  label: await bar(page).locator('.k-lcd .t').innerText(),
  value: await bar(page).locator('.k-lcd .v').innerText(),
})
/** 回放交易面板「起点 …」那一行里的时刻。 */
const panelStart = async (page: Page) => {
  const text = await page
    .locator('#pane2')
    .getByText(/^起点 \d{4}-/)
    .innerText()
  return /^起点 (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/.exec(text)![1]
}

for (const timezone of ['local', 'utc'] as const) {
  test(`replay-zone-${timezone}: 控制条读数与回放交易面板的起点是同一个时刻、同一个时区`, async ({ page }) => {
    const target = await startAt(page, timezone)
    await page.locator('#pane2').getByRole('button', { name: '开始回放交易' }).click()
    const clock = await barClock(page)
    const start = await panelStart(page)
    // 控制条暂停在起点，读数就是起点：两处文字一样
    expect(start).toBe(clock.value)
    expect(clock.label).toContain(timezone === 'utc' ? 'UTC' : '本地')
    // 并且就是这个时区里的那一刻（手算：东八区本地比 UTC 多 8 小时）
    const shown = new Date(target + (timezone === 'local' ? 8 * 3_600_000 : 0))
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ')
    expect(clock.value).toBe(shown)
  })
}
