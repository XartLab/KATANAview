// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { frames, near, scan } from './chart-pixels'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 拖出来的止盈止损先是草稿（#1732 F6，照 TradingView Paper Trading：拖 TP / SL 出预览线与预计盈亏，持仓线上 Discard / Confirm）：
// 一键交易关着时松手不挂单，画一条草稿虚线，持仓线左边出现「确认」「放弃」；确认才经网关挂，放弃或图有焦点时的 Esc 丢掉（别处的 Esc 不碰）；一键交易开着松手直接挂。
// 断言用户看到的：台账里有没有新单、画布上草稿线那一行的涨色像素、持仓线上的「确认」块。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const PLOT_X = 300

type OrderRow = { id: string; state: string; price: string | null; comment: string }
const working = async (page: Page, account: string) =>
  (await page.evaluate((id) => window.agent!.execution.orders({ account: id }) as OrderRow[], account)).filter(
    (order) => order.state === 'working',
  )
const position = (page: Page, account: string) =>
  page.evaluate(
    (id) =>
      (window.agent!.execution.positions(id) as { qty: string; avgPrice: string | null }[]).find(
        (row) => row.qty !== '0',
      ) ?? null,
    account,
  )

async function openWithPosition(page: Page) {
  await page.setViewportSize({ width: 1100, height: 760 })
  await openPanel(page, { kind: 'chart', symbol: SIM1, settings: { timeframe: 'M1' }, width: 1000, height: 420 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), START)
  const account = await page.evaluate(async () => {
    const result = await window.panelHarness.execution.openReplayAccount({
      name: '图上交易',
      instrument: 'SIM1USDT-PERP.SIM',
      currency: 'USDT',
      initialCash: '10000',
    })
    if (!result.ok) throw new Error(result.message)
    return result.id!
  })
  await setTime(page, FIXED_TIME + 120_000)
  await expect(page.getByRole('button', { name: /^买 / })).toBeEnabled({ timeout: 30_000 })
  await page.getByRole('button', { name: /^买 / }).click()
  await setTime(page, FIXED_TIME + 130_000)
  await expect.poll(() => position(page, account), { timeout: 30_000 }).toMatchObject({ qty: '1' })
  await frames(page)
  const entry = Number((await position(page, account))!.avgPrice)
  const y = await page.evaluate((p) => window.panelHarness.chart()!.priceToCoordinate(p)!, entry)
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  return { account, y, box }
}

/** 从持仓线（y）往上拖 50 像素，松手。 */
async function dragUp(page: Page, box: { x: number; y: number }, y: number) {
  await page.mouse.move(box.x + PLOT_X, box.y + y)
  await page.mouse.down()
  await page.mouse.move(box.x + PLOT_X, box.y + y - 20, { steps: 4 })
  await page.mouse.move(box.x + PLOT_X, box.y + y - 50, { steps: 4 })
  await page.mouse.up()
  await frames(page)
}
/** 持仓线上命中这个 id 的横坐标。 */
const span = (page: Page, y: number, id: string) =>
  page.evaluate(
    ([py, want]) => {
      const chart = window.panelHarness.chart()!
      const out: number[] = []
      for (let x = 0; x < chart.element.clientWidth; x += 1) if (chart.hitAt(x, py as number) === want) out.push(x)
      return out
    },
    [y, id] as const,
  )
const clickChip = async (page: Page, box: { x: number; y: number }, y: number, key: 'confirm' | 'discard') => {
  const xs = await span(page, y, `trade:position:${key}`)
  expect(xs.length).toBeGreaterThan(8)
  await page.mouse.click(box.x + xs[Math.floor(xs.length / 2)], box.y + y)
}
/** 草稿线那一行（拖到的 y，上下 2 像素、标签条左边的线段）里图的涨色像素数。 */
const upOnRow = async (page: Page, y: number) => {
  const up = await page.evaluate(() => {
    const color = window.panelHarness.chart()!.options().colors.up
    const probe = document.createElement('i')
    probe.style.color = color
    document.body.append(probe)
    const [r, g, b] = getComputedStyle(probe).color.match(/\d+/g)!.map(Number)
    probe.remove()
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
  })
  await frames(page)
  return (await scan(page, 0, { x0: 60, x1: 260, y0: y - 2, y1: y + 2 }, near(up))).hits
}
const draftItem = (page: Page) =>
  page
    .getByRole('list', { name: '图上的交易线' })
    .getByRole('listitem')
    .filter({ hasText: /^草稿：止盈/ })

test.describe('拖出止盈止损的草稿', () => {
  test('chart-position-draft-confirm: 拖出止盈先是草稿（不挂单、画虚线），点「确认」才挂；「放弃」与图上的 Esc 丢掉，别处的 Esc 不丢', async ({
    page,
  }) => {
    const { account, y, box } = await openWithPosition(page)
    const before = await upOnRow(page, y - 50)
    await dragUp(page, box, y)
    await expect(draftItem(page)).toHaveCount(1)
    await expect.poll(() => working(page, account)).toEqual([])
    // 草稿线：拖到的那一行多出一段涨色的虚线
    await expect.poll(() => upOnRow(page, y - 50)).toBeGreaterThan(before + 20)

    // 放弃：草稿没了，台账里还是没有单
    await clickChip(page, box, y, 'discard')
    await expect(draftItem(page)).toHaveCount(0)
    await expect.poll(() => upOnRow(page, y - 50)).toBeLessThanOrEqual(before + 5)
    await expect.poll(() => working(page, account)).toEqual([])

    // 别处的 Esc（焦点不在这张图上）不碰草稿
    await dragUp(page, box, y)
    await expect(draftItem(page)).toHaveCount(1)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Escape')
    await expect(draftItem(page)).toHaveCount(1)
    // 图有焦点时 Esc 丢掉
    await page.locator('.kc-chart-plot').focus()
    await page.keyboard.press('Escape')
    await expect(draftItem(page)).toHaveCount(0)
    await expect.poll(() => working(page, account)).toEqual([])

    // 确认：台账里多一张保护单止盈，草稿没了
    await dragUp(page, box, y)
    await expect(draftItem(page)).toHaveCount(1)
    await clickChip(page, box, y, 'confirm')
    await expect.poll(() => working(page, account)).toMatchObject([{ comment: '保护单：止盈' }])
    await expect(draftItem(page)).toHaveCount(0)
  })

  test('chart-position-draft-onetap: 一键交易开着，拖出止盈松手直接挂单，没有草稿', async ({ page }) => {
    const { account, y, box } = await openWithPosition(page)
    await page.evaluate(() => window.panelHarness.setOneTap(true))
    await dragUp(page, box, y)
    await expect.poll(() => working(page, account)).toMatchObject([{ comment: '保护单：止盈' }])
    await expect(draftItem(page)).toHaveCount(0)
  })
})
