// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, SIM3, FIXED_TIME, backtestSpan, openPanel } from './support'

// 研究工作流（M3，#1993）：指标库「示例」里加「均线交叉（策略）」，本机服务跑同一份运行时、回放撮合成交；
// 断言图上的买入箭头打在成交那一根（信号根的下一根）的低点下方，回测面板的交易笔数与净利润跟页面里按定义另算的一致；
// 脚本扫描拿同一份脚本扫一张三个品种的自选，结果表只含满足「快线高于慢线」的品种，列是脚本的两个输出。
// 行情是本机服务测试车道的模拟行情；另算不读脚本与服务的输出，只读图上的 K 线。

/** 回测只跑这一段：最近 300 根收了盘的 1 分钟线，图上头一屏就有，另算用同一段。 */
const SPAN = { from: FIXED_TIME - 300 * 60_000, to: FIXED_TIME - 60_000 }

const FAST = 9
const SLOW = 21

async function addStrategy(page: Page) {
  await page.setViewportSize({ width: 1960, height: 1200 })
  await openPanel(page, {
    kind: 'chart',
    toolbar: true,
    symbol: SIM1,
    width: 960,
    height: 540,
    settings: { timeframe: 'M1', ...backtestSpan(SIM1, 'M1', SPAN.from, SPAN.to) },
    peer: { kind: 'backtest', symbol: null },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('/')
  const library = page.getByRole('dialog', { name: '指标' })
  await library.getByRole('group', { name: '来源' }).getByRole('button', { name: '示例' }).click()
  await library.getByRole('option', { name: /均线交叉（策略）/ }).click()
  await expect(library.getByRole('status')).toHaveText(/^已添加 /)
  await page.keyboard.press('Escape')
}

/** 按定义另算：EMA 交叉的信号、下一根开盘成交、只做多、一个仓位；最后一根的信号不成交。 */
const expected = (page: Page) =>
  page.evaluate(
    ({ fast, slow, from, to, step }) => {
      const chart = window.panelHarness.chart()!
      const all = chart.mainSeries().bars()
      const start = all.findIndex((bar) => bar.time >= from)
      const bars = all.slice(start).filter((bar) => bar.time <= to)
      const kf = 2 / (fast + 1)
      const ks = 2 / (slow + 1)
      let f = Number.NaN
      let s = Number.NaN
      let holding = false
      let entry = -1
      const trades: { entry: number; exit: number | null }[] = []
      bars.forEach((bar, index) => {
        const [pf, ps] = [f, s]
        f = Number.isNaN(f) ? bar.close : bar.close * kf + f * (1 - kf)
        s = Number.isNaN(s) ? bar.close : bar.close * ks + s * (1 - ks)
        if (Number.isNaN(pf) || index + 1 >= bars.length) return
        if (!holding && pf <= ps && f > s) {
          holding = true
          entry = index + 1
          trades.push({ entry, exit: null })
        } else if (holding && pf >= ps && f < s) {
          holding = false
          trades[trades.length - 1].exit = index + 1
        }
      })
      const closed = trades.filter((trade) => trade.exit !== null)
      let net = 0
      let wins = 0
      let losses = 0
      // 每次买权益的 100%：数量按信号那根的收盘价算，照步长往下取整。
      const lots = trades.map((trade) => {
        const qty = Math.floor((10_000 + net) / bars[trade.entry - 1].close / step + 1e-9) * step
        if (trade.exit !== null) {
          const pnl = qty * (bars[trade.exit].open - bars[trade.entry].open)
          net += pnl
          if (pnl > 0) wins++
          if (pnl < 0) losses++
        }
        return qty
      })
      // 每根的量平分给四个路径点：开盘点的量要够买的数量，成交价才是开盘价。
      const thin = trades
        .flatMap((trade, at) => [trade.entry, trade.exit ?? trade.entry].map((bar) => ({ bar, qty: lots[at] })))
        .filter(({ bar, qty }) => bars[bar].volume / 4 < qty)
      const range = chart.visibleLogicalRange()!
      // 取右侧的进场，避开会推开箭头的左上角图例。箭头让开同宽范围内的相邻影线。
      const visible = trades
        .map((trade) => trade.entry)
        .filter((at) => at + start > range.from + 2 && at + start < range.to - 2)
      const marked = visible.at(-1)
      return {
        count: closed.length,
        wins,
        losses,
        entries: trades.map((trade) => bars[trade.entry].time),
        firstTrade: closed.slice(0, 1).flatMap(({ entry, exit }) => [bars[entry].time, bars[exit!].time]),
        range: [range.from, range.to, bars.length],
        net: net > 0 ? `+${net.toFixed(2)}` : net.toFixed(2),
        thin,
        marked:
          marked === undefined
            ? null
            : {
                x: chart.logicalToCoordinate(marked + start),
                lowY: chart.priceToCoordinate(Math.min(...bars.slice(marked - 1, marked + 2).map((b) => b.low)))!,
              },
      }
    },
    { fast: FAST, slow: SLOW, step: 0.00001, ...SPAN },
  )

/** 买入箭头的颜色（--pnl-up，按画布的写法归一成 rgb）在竖条（x ± 5，低点下 3 到 14px）里的像素数。 */
const buyPixels = (page: Page, at: { x: number; lowY: number }) =>
  page.evaluate((at) => {
    const probe = document.createElement('canvas').getContext('2d')!
    probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--pnl-up-area').trim() || '#5bd36b'
    const hex = probe.fillStyle as string
    const rgb = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
    const chart = window.panelHarness.chart()!
    const canvas = chart.screenshot()
    const scale = canvas.width / chart.element.clientWidth
    const data = canvas
      .getContext('2d')!
      .getImageData(
        Math.round((at.x - 5) * scale),
        Math.round((at.lowY + 3) * scale),
        Math.round(10 * scale),
        Math.round(11 * scale),
      ).data
    let hits = 0
    for (let index = 0; index < data.length; index += 4)
      if (rgb.every((value, channel) => Math.abs(data[index + channel] - value) <= 6)) hits++
    return hits / (scale * scale)
  }, at)

test('切换周期等待新历史，空响应不能沿用上一周期报告', async ({ page }) => {
  let hold = false
  const pending: Array<() => void> = []
  await page.routeWebSocket('**/*', (socket) => {
    const server = socket.connectToServer()
    socket.onMessage((message) => {
      // 测试行情会主动推送当前柱，这里保留无历史也无实时柱的场景。
      if (hold && typeof message === 'string' && message.includes('"bars.subscribe"')) return
      if (hold && typeof message === 'string' && message.includes('"bars.get"')) {
        const request = JSON.parse(message)
        pending.push(() => socket.send(JSON.stringify({ type: 'done', id: request.id })))
        return
      }
      server.send(message)
    })
  })
  await addStrategy(page)
  const report = page.locator('#pane2')
  const trades = report.getByRole('button', { name: /^交易 \d+$/ })
  await expect(trades).toBeVisible()
  hold = true
  await page.locator('#pane').getByRole('button', { name: '1h', exact: true }).click()
  await expect.poll(() => pending.length).toBeGreaterThan(0)
  await expect(trades).toBeHidden()
  for (const finish of pending) finish()
  await expect(page.locator('#pane')).toContainText('没有数据')
  await expect(trades).toBeHidden()
})

test('research-strategy-report', async ({ page }) => {
  // 第一次要下载编译器、服务里要冷加载编译器：比默认的 30 秒长。
  test.setTimeout(90_000)
  await addStrategy(page)
  const report = page.locator('#pane2')
  const stats = report.getByRole('region', { name: '关键指标' })
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(stats).toBeVisible({ timeout: 45_000 })
  const want = await expected(page)
  expect(want.count, '样本里要有已平的交易').toBeGreaterThan(0)
  expect(want.thin, '成交那几根的量要够买的数量').toEqual([])
  await expect(stats.locator('[data-key="net"]').getByText(want.net, { exact: true })).toBeVisible()
  await expect(stats.locator('[data-key="winRate"]')).toContainText(`${want.wins} 胜 / ${want.losses} 负`)
  await expect(stats.locator('[data-key="trades"] .k-keystats-value')).toHaveText(String(want.count))

  // 已平仓和未平仓分表。没有未平仓时不显示第二张表。
  const trades = report.getByRole('button', { name: /^交易 \d+$/ })
  await trades.click()
  const list = report.getByRole('table', { name: `已平仓 · ${want.count}`, exact: true })
  await expect(list.getByRole('row')).toHaveCount(want.count + 1)
  const open = want.entries.length - want.count
  const positions = report.getByRole('table', { name: /^未平仓 · / })
  if (open) {
    await expect(positions).toHaveAccessibleName(`未平仓 · ${open}`)
    await expect(positions.getByRole('row')).toHaveCount(open + 1)
  } else await expect(positions).toHaveCount(0)

  // 加策略后，成交箭头直接出现在进场柱低点下方。
  expect(want.marked, `可见范围里要有一笔进场：${JSON.stringify(want)}`).not.toBeNull()
  await expect
    .poll(async () => buyPixels(page, (await expected(page)).marked!), { timeout: 20_000 })
    .toBeGreaterThan(15)

  // 交易行定位到进出场两根 K 线。切换报告页后，仍可回放同一笔。
  const first = list.getByRole('row').nth(1)
  await first.click()
  await expect(first).toHaveAttribute('aria-selected', 'true')
  await expect(report.getByText(/^#1 · 多 · /)).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate((times) => {
        // 向前补历史会改变下标，按交易时刻重新找柱。
        const chart = window.panelHarness.chart()!
        const range = chart.visibleLogicalRange()!
        const bars = chart.mainSeries().bars()
        return times.every((time) => {
          const index = bars.findIndex((bar) => bar.time === time)
          return index >= 0 && range.from <= index && range.to >= index
        })
      }, want.firstTrade),
    )
    .toBe(true)
  await report.getByRole('button', { name: '概览', exact: true }).click()
  await trades.click()
  await expect(first).toHaveAttribute('aria-selected', 'true')
  await report.getByRole('button', { name: '回放这笔' }).click()
  const replay = page.getByRole('region', { name: '单笔回放' })
  await expect(replay).toBeVisible()
  await expect(replay.getByRole('slider', { name: '回放进度' })).toBeVisible()
  await replay.getByRole('button', { name: '退出回放' }).click()
  await expect(replay).toBeHidden()

  // 平仓明细按出场时间倒排。点第一行后，外层列表应选中同一笔，保留原来的展开操作。
  await report.getByRole('button', { name: '表现', exact: true }).click()
  await report
    .locator('details > summary')
    .filter({ hasText: /^已平仓明细$/ })
    .click()
  const kpis = report.locator('[data-slot="strategy-report-kpis"]')
  await expect(kpis.locator('[data-metric="tradeCount"]')).toBeVisible()
  await expect(kpis.locator('[data-metric="tradeCount"]')).toHaveText(`交易笔数${want.count}`)
  await expect(report.getByText(new RegExp(`^未平 ${open} 笔`))).toBeVisible()
  await expect(kpis.locator('[data-metric="netProfit"]')).toHaveText(
    new RegExp(`^净利润${want.net.replace(/[+.]/g, (char) => `\\${char}`)}`),
  )
  await report.getByRole('tab', { name: '平仓明细' }).click()
  const lastClosed = report.getByRole('treegrid', { name: '平仓明细' }).getByRole('row').nth(1)
  await lastClosed.click()
  await expect(lastClosed).toHaveAttribute('aria-expanded', 'true')
  await trades.click()
  await expect(list.getByRole('row', { selected: true }).getByRole('cell').first()).toHaveText(String(want.count))
})

const SIMS = [SIM1, 'SIM2USDT-PERP.SIM', SIM3]

test('research-script-scan', async ({ page }) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 1000, height: 700 })
  const lists = [{ id: 'w-scan', name: '扫描', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]
  await openPanel(page, {
    kind: 'scriptScreener',
    symbol: null,
    width: 960,
    height: 600,
    watchlists: lists,
    settings: { list: 'w-scan', script: 'example:ma-cross', interval: 'M1' },
  })
  const scan = page.getByRole('button', { name: '扫描', exact: true })
  // 没加条件：三个品种都算出来，列是脚本的两个输出（快线、慢线）。
  await scan.click()
  const table = page.getByRole('grid', { name: '扫描结果' })
  await expect(table.getByRole('row')).toHaveCount(4, { timeout: 45_000 })
  // 标题按完整列序及单位核对，排除标题以外的排序箭头和调整列宽手柄。
  await expect(table.getByRole('columnheader').locator('.k-grid-head-name')).toHaveText([
    '',
    '代码',
    '名称',
    '收盘元',
    '涨跌幅%',
    '5日涨幅%',
    '20日涨幅%',
    '连板数板',
    '成交额',
    '换手率%',
    '量比比前5日',
    '总市值',
    '流通市值',
    'RSI14Wilder',
    'Fast',
    'Slow',
  ])
  const values = await table.getByRole('row').evaluateAll((rows) =>
    rows.slice(1).map((row) => {
      const cells = [...row.querySelectorAll('[role="gridcell"], [role="rowheader"]')].map(
        (cell) => cell.textContent ?? '',
      )
      // 前两列为勾选和代码，基础行情列后是脚本的两个输出。
      return { symbol: cells[1], fast: Number(cells.at(-2)), slow: Number(cells.at(-1)) }
    }),
  )
  expect(values.map((row) => row.symbol).sort()).toEqual([...SIMS].sort())
  // 快线的数用快线的颜色写（脚本声明里的颜色）。
  await expect(table.locator('[data-output="0"]').first()).toHaveCSS('color', 'rgb(0, 184, 212)')

  // 加条件「Fast 高于 Slow」：只留快线高于慢线的品种。
  await page.getByRole('group', { name: '条件', exact: true }).getByRole('button', { name: 'Fast' }).click()
  const chip = page.getByRole('group', { name: 'Fast 的条件' })
  await chip.getByRole('combobox', { name: '跟什么比' }).click()
  await page.getByRole('option', { name: 'Slow' }).click()
  await scan.click()
  const kept = values.filter((row) => row.fast > row.slow).map((row) => row.symbol)
  await expect(table.getByRole('row')).toHaveCount(kept.length + 1)
  if (kept.length > 0) await expect(table.getByRole('rowheader')).toHaveText(kept)

  // 结果行右键：加自选、在图上打开、挂告警（比的是另一个输出，挂不成价位告警，灰着）。
  if (kept.length > 0) {
    await table.getByRole('rowheader').first().click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: /^加自选/ })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /^在图上打开/ })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /^对这个条件挂告警/ })).toHaveAttribute('aria-disabled', 'true')
  }
})
