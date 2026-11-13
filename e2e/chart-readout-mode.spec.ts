// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { a11yProblems } from './a11y'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'
import { waitFrames } from './settle'

// 图表的键盘读数模式（#474 第 4 步）：绘图区聚焦后 Enter 进入，←/→ 十字线逐根走，Home / End / PageUp / PageDown 跳，Esc 退出。
// 读出在专用的视觉隐藏 role=status 区域里，只在用户按键后写。测试台里模拟行情，时间固定在 03:03:30 UTC（M5，最新一根走了几分钟，
// 开高低收各不相同），页面时区 UTC。断言的是读出区的文字逐项等于引擎里那一根的开高低收（按图的价格精度写成字，当独立的参照）、
// 图例 / 数据窗口跟着十字线、退出后十字线没了、模式外 ← 仍是滚动。没有在真实读屏器上听过：未验证。

test.use({ viewport: { width: 760, height: 480 } })

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const pad = (value: number) => String(value).padStart(2, '0')
const stamp = (time: number) => {
  const at = new Date(time)
  return (
    `${WEEKDAYS[at.getUTCDay()]} ${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())} ` +
    `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`
  )
}

async function openChart(page: Page) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 360,
    settings: { timeframe: 'M5', showDataWindow: true },
    time: FIXED_TIME + 210_000,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 30, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
  await page.locator('.kc-chart-plot').focus()
}

const status = (page: Page) => page.locator('.kc-chart-plot [role="status"]')

/** 从右数第 back 根（1 是最新一根）：按图的价格精度写好的开高低收、涨跌和时间，读出区应该读到的字。 */
const expected = (page: Page, back: number) =>
  page.evaluate((back) => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const precision = chart.options().precision!
    const bar = bars[bars.length - back]
    const before = bars[bars.length - back - 1]
    const change = before ? bar.close - before.close : null
    const sign = change !== null && change >= 0 ? '+' : ''
    return {
      time: bar.time,
      open: bar.open.toFixed(precision),
      high: bar.high.toFixed(precision),
      low: bar.low.toFixed(precision),
      close: bar.close.toFixed(precision),
      change:
        change === null
          ? '—'
          : `${sign}${change.toFixed(precision)} (${sign}${((change / before.close) * 100).toFixed(2)}%)`,
    }
  }, back)

/** 读出区的文字应该是这一根的：时间、开高低收、涨跌逐项对。 */
async function expectReads(page: Page, back: number) {
  const bar = await expected(page, back)
  await expect(status(page)).toHaveText(
    `${stamp(bar.time)}，开 ${bar.open}，高 ${bar.high}，低 ${bar.low}，收 ${bar.close}，涨跌 ${bar.change}`,
  )
  return bar
}

/** 图上可见的第一根、最后一根的序号，和总根数。 */
const view = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const range = chart.visibleLogicalRange()!
    return { from: range.from, to: range.to, count: chart.mainSeries().bars().length }
  })

test('Enter 进入读数模式，← 按 k 次读到倒数第 k+1 根的开高低收，图例与数据窗口跟着十字线', async ({ page }) => {
  await openChart(page)
  await expect(status(page)).toHaveText('')
  await page.keyboard.press('Enter')
  await expect(status(page)).toContainText('读数模式')
  // 进模式时十字线在最新一根上，图例读的不再是「最新」。
  await expect(page.locator('.kc-dw-tag')).toHaveCount(0)
  for (let k = 1; k <= 4; k += 1) {
    await page.keyboard.press('ArrowLeft')
    const bar = await expectReads(page, k + 1)
    // 数据窗口读的是同一根：日期时间、收盘、涨跌。
    // 读出区是按键同步写的；数据窗口跟着图例读数按帧更新，晚一帧，所以等它。
    const rows = () =>
      page.evaluate(() =>
        Object.fromEntries(
          [...document.querySelectorAll('.kc-data-window .kc-dw-body > .kc-dw-rows .kc-dw-row')].map((row) => [
            row.querySelector('dt')!.textContent!,
            row.querySelector('dd')!.textContent!,
          ]),
        ),
      )
    await expect.poll(async () => (await rows())['收盘']).toBe(bar.close)
    expect((await rows())['涨跌']).toBe(bar.change)
  }
  await page.keyboard.press('ArrowRight')
  await expectReads(page, 4)
})

test('Home 落在第一根可见，End 落在最新一根，PageUp / PageDown 一次 10 根', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press('Enter')
  await page.keyboard.press('PageUp')
  await expectReads(page, 11)
  await page.keyboard.press('PageUp')
  await expectReads(page, 21)
  await page.keyboard.press('PageDown')
  await expectReads(page, 11)
  await page.keyboard.press('End')
  await expectReads(page, 1)
  await page.keyboard.press('Home')
  const shown = await view(page)
  await expectReads(page, shown.count - Math.max(0, Math.ceil(shown.from)))
})

test('走到可见范围边缘时图跟着滚，十字线那一根始终看得见', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Home')
  const before = await view(page)
  await page.keyboard.press('ArrowLeft')
  const first = Math.max(0, Math.ceil(before.from))
  await expectReads(page, before.count - (first - 1))
  await expect.poll(async () => (await view(page)).from).toBeLessThan(before.from)
  // 滚完以后那一根在可见范围里。
  await expect.poll(async () => Math.ceil((await view(page)).from)).toBeLessThanOrEqual(first - 1)
})

test('停在头 / 尾时读出补一句，不再往外走', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowRight')
  await expect(status(page)).toContainText('已是最新一根')
  const bar = await expected(page, 1)
  await expect(status(page)).toContainText(`收 ${bar.close}`)
})

test('Esc 退出：十字线撤掉、读出区不再变，再按 ← 回到滚动', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowLeft')
  await expectReads(page, 2)
  await expect(page.locator('.kc-dw-tag')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(status(page)).toHaveText('已退出读数模式')
  // 十字线撤掉：图例和数据窗口回到「最新」。
  await expect(page.locator('.kc-dw-tag')).toHaveText('最新')
  const before = await view(page)
  await page.keyboard.press('ArrowLeft')
  // 模式外 ← 是滚动：可见范围往左挪，十字线不回来，读出区不变。
  await expect.poll(async () => (await view(page)).from).toBeLessThan(before.from - 0.5)
  await expect(page.locator('.kc-dw-tag')).toHaveText('最新')
  await expect(status(page)).toHaveText('已退出读数模式')
  // 模式外 Home / PageUp 不拦，读出区仍不变。
  await page.keyboard.press('PageUp')
  await page.keyboard.press('Home')
  await expect(status(page)).toHaveText('已退出读数模式')
})

test('读出区只在按键后变：行情一直推，文字一个字也不动', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  const text = (await expected(page, 3)).close
  await expectReads(page, 3)
  const watching = status(page).evaluate(
    (node) =>
      new Promise<number>((resolve) => {
        let writes = 0
        const observer = new MutationObserver((records) => (writes += records.length))
        observer.observe(node, { characterData: true, childList: true, subtree: true })
        setTimeout(() => {
          observer.disconnect()
          resolve(writes)
        }, 3000)
      }),
  )
  // 观察期间每 100 毫秒往前拨 400 毫秒：行情在推，最新一根在变（拨过 5 分钟边界还会开新柱）。
  const stop = Date.now() + 2700
  for (let at = FIXED_TIME + 210_000; Date.now() < stop; at += 400) {
    await setTime(page, at)
    await waitFrames(page, 6)
  }
  expect(await watching).toBe(0)
  await expect(status(page)).toContainText(`收 ${text}`)
})

test('Enter 在绘图栏的按钮上还是点按钮，不进读数模式', async ({ page }) => {
  await openChart(page)
  await page.locator('.kc-chart button:visible').first().focus()
  await page.keyboard.press('Enter')
  await expect(status(page)).toHaveText('')
})

test('读数模式里 axe 没有新的违规', async ({ page }) => {
  await openChart(page)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowLeft')
  await expectReads(page, 2)
  expect(await a11yProblems(page, 'chart-readout')).toEqual([])
})
