// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM_EX_RIGHTS_DATE, simFactors } from '../packages/market/src/sim/index.ts'
import { steady } from './chart-pixels'
import { openPanel } from './support'

// 复权开关（#460）：模拟深主板（004998.XSHE）在 2026-06-15 有一次除权除息（10 送 3 派 5，模拟市场里写死的）。
// 经本机服务（共用的测试服务，车道时钟钉在 FIXED_TIME）打开它的日线，点底栏的 ADJ 切到前复权：
// 除权日之前的每一根都按因子（除权前一天的不复权收盘 ÷ 除权参考价）往下调了，之后的不变；再点一下回到不复权。
// 断言的是图上序列里的柱，也读画布：除权前后两根 K 线在画布上的上下位置（像素探针），不复权时两根之间隔着一段空，前复权后接上。
// 因子由测试自己从模拟市场算一遍，不读界面里的数。
// 后复权时图上的价乘了因子、不是成交价：价格轴的「+」与右键菜单里在指针价加告警、下单的项都灰着写原因；不复权时能点（#460 审查）。

const SYMBOL = '004998.XSHE'
const EX_DAY = Date.parse(`${SIM_EX_RIGHTS_DATE}T00:00:00Z`)
const [{ factor: FACTOR }] = simFactors(SYMBOL)

const closes = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness
      .chart()!
      .mainSeries()
      .bars()
      .map((bar) => [bar.time, bar.close] as const),
  )

const DAY = 86_400_000
const HINT = '后复权时图上的价不是成交价，切回不复权或前复权再下单'

/**
 * 画布（主层）上 time 那根 K 线竖着占的像素范围（CSS 像素）：在它的 x 上下扫一列，找涨色或跌色的像素。
 * 先把可见范围摆在除权日前后十来根，等画面稳下来再扫。
 */
async function candleSpan(page: Page, time: number) {
  await page.evaluate(({ from, to }) => window.panelHarness.chart()!.setVisibleTimeRange({ from, to }), {
    from: EX_DAY - 12 * DAY,
    to: EX_DAY + 12 * DAY,
  })
  await page.evaluate(() => window.panelHarness.settle())
  await steady(page)
  return page.evaluate((at) => {
    const chart = window.panelHarness.chart()!
    const el = document.querySelector<HTMLCanvasElement>('.kc-live-chart canvas')!
    const scale = el.width / el.getBoundingClientRect().width
    // 把选项里的颜色规整成 [r, g, b]（写法可能是 #hex 也可能是 rgb()）
    const probe = document.createElement('canvas').getContext('2d')!
    const rgb = (color: string) => {
      probe.fillStyle = color
      const hex = probe.fillStyle
      return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    }
    const inks = [rgb(chart.options().colors.up), rgb(chart.options().colors.down)]
    const x = Math.round(chart.timeToCoordinate(at)! * scale)
    const data = el.getContext('2d')!.getImageData(x, 0, 1, el.height).data
    let top = Infinity
    let bottom = -1
    for (let y = 0; y < el.height; y++) {
      const [r, g, b] = [data[y * 4], data[y * 4 + 1], data[y * 4 + 2]]
      if (!inks.some((ink) => Math.abs(r - ink[0]) <= 8 && Math.abs(g - ink[1]) <= 8 && Math.abs(b - ink[2]) <= 8))
        continue
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    return { top: top / scale, bottom: bottom / scale }
  }, time)
}

/** 除权前一根的下沿到除权那根的上沿隔着几个像素（负数是两根上下有重叠）。 */
async function exGap(page: Page, lastBefore: number) {
  const before = await candleSpan(page, lastBefore)
  const ex = await candleSpan(page, EX_DAY)
  expect(before.bottom).toBeGreaterThan(before.top)
  expect(ex.bottom).toBeGreaterThan(ex.top)
  return { gap: ex.top - before.bottom, before }
}

test('chart-adjust-forward', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 560 })
  await openPanel(page, { kind: 'chart', symbol: SYMBOL, width: 1000, height: 460, settings: { timeframe: 'D' } })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 100, undefined, {
    timeout: 20_000,
  })
  const raw = new Map(await closes(page))
  const before = [...raw.keys()].filter((time) => time < EX_DAY)
  const after = [...raw.keys()].filter((time) => time >= EX_DAY)
  expect(before.length).toBeGreaterThan(20)
  expect(after.length).toBeGreaterThan(20)
  // 不复权价在除权日跳下来一截（因子 > 1.3）。
  expect(FACTOR).toBeGreaterThan(1.3)
  const lastBefore = before.at(-1)!
  // 画布上：不复权时除权前一根整根画在除权那根上方，中间隔着一段空。
  const rawLook = await exGap(page, lastBefore)
  expect(rawLook.gap).toBeGreaterThan(10)

  const toggle = page.getByRole('button', { name: '复权 ADJ', exact: true })
  await expect(toggle).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(toggle).toHaveText('ADJ')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  // 开着时字是强调色（跟关着时不同）。
  const color = await toggle.evaluate((element) => getComputedStyle(element).color)
  await page.mouse.move(0, 0)

  // 换成复权的柱：除权日之前的收盘都变成不复权 ÷ 因子，之后的不变。
  await expect
    .poll(async () => {
      const shown = new Map(await closes(page))
      return before.every((time) => Math.abs(shown.get(time)! - raw.get(time)! / FACTOR) < 1e-9)
    })
    .toBe(true)
  const forward = new Map(await closes(page))
  for (const time of after) expect(forward.get(time)).toBe(raw.get(time))
  // 除权前一天的前复权收盘接上除权日：跟除权日的开盘差不到一个涨跌停（不复权时差了三成多）。
  const exOpen = await page.evaluate(
    (time) =>
      window.panelHarness
        .chart()!
        .mainSeries()
        .bars()
        .find((bar) => bar.time === time)!.open,
    EX_DAY,
  )
  expect(Math.abs(forward.get(lastBefore)! / exOpen - 1)).toBeLessThan(0.1)
  expect(raw.get(lastBefore)! / exOpen).toBeGreaterThan(1.2)
  // 画布上：前复权后两根接上（空没了，至少少了十个像素），除权前那根在画布上的位置也变了。
  const forwardLook = await exGap(page, lastBefore)
  expect(forwardLook.gap).toBeLessThan(rawLook.gap - 10)
  expect(forwardLook.gap).toBeLessThan(4)
  expect(Math.abs(forwardLook.before.bottom - rawLook.before.bottom)).toBeGreaterThan(5)

  // 再点一下：回到不复权，颜色也回去。
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(async () => new Map(await closes(page)).get(lastBefore)).toBe(raw.get(lastBefore))
  expect(await toggle.evaluate((element) => getComputedStyle(element).color)).not.toBe(color)
})

/** 右键菜单里在指针价建告警、下单的两项；name 里带着灰着时写的原因。 */
async function contextItems(page: Page) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + 300, box.y + 200, { button: 'right' })
  const menu = page.getByRole('menu', { name: '图表菜单' })
  await expect(menu).toBeVisible()
  const alert = menu.getByRole('menuitem', { name: /^在 \S+ 添加提醒…/ })
  const ticket = menu.getByRole('menuitem', { name: /^在 \S+ 下单…/ })
  return { menu, alert, ticket }
}

/** 价格轴的「+」菜单里那一项（不在回放交易时只有加告警）。 */
async function plusAlert(page: Page) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.move(box.x + 300, box.y + 140)
  await page.mouse.move(box.x + 300, box.y + 150, { steps: 3 })
  const plus = page.getByRole('button', { name: /^在 .+ 加提醒$/ })
  await expect(plus).toBeVisible()
  await plus.click()
  const menu = page.getByRole('menu', { name: /^在 .+ 加提醒$/ })
  await expect(menu).toBeVisible()
  return { menu, alert: menu.getByRole('menuitem', { name: /^在 \S+ 添加提醒…/ }) }
}

test('chart-adjust-backward-price-entries', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 560 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SYMBOL,
    width: 1000,
    height: 460,
    settings: { timeframe: 'D', adjust: 'backward' },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 100, undefined, {
    timeout: 20_000,
  })
  // 后复权真的生效了：除权前的柱是不复权价（跟前复权比是乘了因子），开关是开着的。
  await expect(page.getByRole('button', { name: '复权 ADJ', exact: true })).toHaveAttribute('aria-pressed', 'true')

  // 「+」：加告警灰着，写原因；点了不开建告警窗。
  const plus = await plusAlert(page)
  await expect(plus.alert).toBeDisabled()
  await expect(plus.alert).toContainText(HINT)
  await page.keyboard.press('Escape')
  await expect(plus.menu).toHaveCount(0)
  // 右键：加告警与「在 ‹价› 下单…」都灰着，写同一句原因。
  const context = await contextItems(page)
  await expect(context.alert).toBeDisabled()
  await expect(context.alert).toContainText(HINT)
  await expect(context.ticket).toBeDisabled()
  await expect(context.ticket).toContainText(HINT)
  await page.keyboard.press('Escape')
  await expect(context.menu).toHaveCount(0)
  expect(await page.evaluate(() => window.panelHarness.dialogs)).toEqual([])

  // 点 ADJ 关成不复权：两处的加告警都能点了，原因也没了（下单窗没做，「下单…」照旧灰着，但不再写复权的原因）。
  await page.getByRole('button', { name: '复权 ADJ', exact: true }).click()
  await expect(page.getByRole('button', { name: '复权 ADJ', exact: true })).toHaveAttribute('aria-pressed', 'false')
  // 换了复权方式图会重新取柱：等新柱到了再把指针挪回图上
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 100)
  await page.evaluate(() => window.panelHarness.settle())
  const plain = await plusAlert(page)
  await expect(plain.alert).toBeEnabled()
  await expect(plain.alert).not.toContainText(HINT)
  await page.keyboard.press('Escape')
  const plainContext = await contextItems(page)
  await expect(plainContext.alert).toBeEnabled()
  await expect(plainContext.ticket).not.toContainText(HINT)
  await plainContext.alert.click()
  await expect.poll(() => page.evaluate(() => window.panelHarness.dialogs.length)).toBe(1)
})
