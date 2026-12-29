// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 自选「图」一组（#2978，TSP W06）：分时小图、日 K 小图。车道拨到 2026-10-27（周二）14:00，模拟 A 股当天有 09:30 到 14:00 的分钟线。
// 断言画出来的东西：价格线的点数（午休不画空段，09:30–14:00 共 181 根）、线的颜色是解析后的涨跌色（换「红涨绿跌」跟着换）、
// 日 K 的根数（点列头 20 ↔ 60）、涨跌停对称轴的带、悬停读数；加密品种的分时写「—」，悬停说为什么。

const at = (text: string) => Date.parse(`${text}+08:00`)
const STOCKS = ['605990.XSHG', '004998.XSHE', '309790.XSHE', '689990.XSHG', '920999.BJSE', '004997.XSHE', '589990.XSHG']

/** 解析一个 CSS 变量成计算后的颜色（rgb(…)）。 */
const resolved = (page: Page, name: string) =>
  page.evaluate((variable) => {
    const probe = document.createElement('i')
    probe.style.color = `var(${variable})`
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, name)

test('自选的分时与日 K 小图：画出线与蜡烛、颜色跟涨跌色设置走、列头换轴与根数、悬停读数', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    width: 1100,
    height: 560,
    time: at('2026-10-27T14:00:00'),
    columns: [
      { id: 'symbol', visible: true, width: 180 },
      { id: 'price', visible: true, width: 110 },
      { id: 'change', visible: true, width: 90 },
      { id: 'intraday', visible: true, width: 140 },
      { id: 'dailyK', visible: true, width: 120 },
    ],
    watchlists: [
      {
        id: 'w-default',
        name: '自选',
        items: [...STOCKS, 'SIM1USDT-PERP.SIM'].map((ref) => ({ type: 'symbol', ref })),
        sort: null,
      },
    ],
  })
  const row = (ref: string) => page.locator(`.kc-wl-row[data-ref="${ref}"]`)
  const intraday = (ref: string) => row(ref).locator('[data-mini="intraday"]')
  const daily = (ref: string) => row(ref).locator('[data-mini="daily"]')

  // 七只 A 股的分时都画出来了：价格线 181 个点（09:30–11:29 的 120 根 + 13:00–14:00 的 61 根，午休不占点）。
  for (const ref of STOCKS) await expect(intraday(ref)).toHaveAttribute('data-state', 'drawn', { timeout: 20_000 })
  const line = intraday('605990.XSHG').locator('path.kc-mini-line')
  const pointsOf = async () => ((await line.getAttribute('d')) ?? '').match(/[ML]/g)?.length ?? 0
  await expect.poll(pointsOf).toBe(181)

  // 线的颜色：svg 上的 is-up / is-down 对应解析后的 --pnl-up / --pnl-down；换成红涨绿跌，同一条线换成另一个色。
  const svg = intraday('605990.XSHG').locator('svg')
  const tone = (await svg.getAttribute('class'))?.includes('is-up') ? 'up' : 'down'
  const up = await resolved(page, '--pnl-up')
  const down = await resolved(page, '--pnl-down')
  expect(up).not.toBe(down)
  await expect(line).toHaveCSS('stroke', tone === 'up' ? up : down)
  await page.evaluate(() => document.documentElement.setAttribute('data-updown', 'cn'))
  await expect(line).toHaveCSS('stroke', tone === 'up' ? down : up)
  await page.evaluate(() => document.documentElement.removeAttribute('data-updown'))

  // 加密品种没有 A 股的交易时段：分时写「—」，悬停说为什么；日 K 照画。
  await expect(intraday('SIM1USDT-PERP.SIM')).toHaveAttribute('data-state', 'dash')
  await expect(intraday('SIM1USDT-PERP.SIM').locator('.kc-mini-dash')).toHaveAttribute('title', /只画 A 股/)
  await expect(daily('SIM1USDT-PERP.SIM')).toHaveAttribute('data-state', 'drawn', { timeout: 20_000 })

  // 日 K：默认 20 根；点列头换 60 根。
  await expect(daily('605990.XSHG').locator('rect')).toHaveCount(20)
  await page.getByTestId('wl-chart-head-dailyK').click()
  await expect(daily('605990.XSHG').locator('rect')).toHaveCount(60)

  // 分时纵轴：点列头换涨跌停对称，画出上下两条带。
  await expect(intraday('605990.XSHG').locator('.kc-mini-band')).toHaveCount(0)
  await page.getByTestId('wl-chart-head-intraday').click()
  await expect(intraday('605990.XSHG').locator('.kc-mini-band')).toHaveCount(2)
  await expect(page.getByTestId('wl-chart-head-intraday')).toContainText('涨跌停')

  // 悬停：读数写时刻、价、相对昨收的涨跌。
  const box = (await svg.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2)
  await expect(page.getByTestId('wl-mini-tip')).toHaveText(/^\d{2}:\d{2}\d+\.\d{2}[+−-]?\d+\.\d{2}%$/)
  await page.mouse.move(0, 0)
  await expect(page.getByTestId('wl-mini-tip')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('周末打开 50 行的自选：分时只画线（没有官方昨收），不发复权因子请求', async ({ page }) => {
  const sent: string[] = []
  page.on('websocket', (socket) => socket.on('framesent', (frame) => sent.push(String(frame.payload))))
  const refs = [...STOCKS, ...Array.from({ length: 50 - STOCKS.length }, (_, i) => `${600100 + i}.XSHG`)]
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    width: 700,
    height: 2400,
    time: at('2026-10-31T10:00:00'),
    columns: [
      { id: 'symbol', visible: true, width: 180 },
      { id: 'intraday', visible: true, width: 140 },
      { id: 'dailyK', visible: true, width: 120 },
    ],
    watchlists: [{ id: 'w-default', name: '自选', items: refs.map((ref) => ({ type: 'symbol', ref })), sort: null }],
  })
  for (const ref of STOCKS) {
    const cell = page.locator(`.kc-wl-row[data-ref="${ref}"] [data-mini="intraday"]`)
    await expect(cell).toHaveAttribute('data-state', 'drawn', { timeout: 30_000 })
    await expect(cell.locator('path.kc-mini-line')).toHaveCount(1)
    await expect(cell.locator('.kc-mini-base')).toHaveCount(0)
    await expect(cell.locator('svg title')).toContainText('没有官方昨收，不画基准线')
  }
  // 最后一行也挂上了图（50 行都在窗口里）。
  await expect(page.locator(`.kc-wl-row[data-ref="${refs[49]}"] [data-mini="daily"]`)).toHaveAttribute(
    'data-state',
    /./,
  )
  // browser-practice-allow fixed-wait: 断言「没有发」，给排着的请求时间发出来
  await page.waitForTimeout(3000)
  expect(sent.filter((frame) => frame.includes('"op":"bars.')).length).toBeGreaterThan(0)
  expect(sent.filter((frame) => frame.includes('adjustFactors'))).toEqual([])
})
