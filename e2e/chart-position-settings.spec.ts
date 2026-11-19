// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { frames, MAGENTA, near, scan } from './chart-pixels'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 图上仓位线的设置（#1732 F5，照 ATAS Trading settings › Position）：显隐、标签偏移、颜色，点标签切换盈亏单位。
// 断言用户看到的：画布上仓位线颜色的像素在不在、标签条（✕）的横向位置、读屏列表里的盈亏文字。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const PLOT_X = 300

const position = (page: Page, account: string) =>
  page.evaluate(
    (id) =>
      (window.agent!.execution.positions(id) as { qty: string; avgPrice: string | null }[]).find(
        (row) => row.qty !== '0',
      ) ?? null,
    account,
  )

/** 开图、回放跟着它、开回放账户、买 1，等仓位线画出来；返回仓位线所在的 y。 */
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
  return { account, entry }
}

const yOf = (page: Page, price: number) =>
  page.evaluate((p) => window.panelHarness.chart()!.priceToCoordinate(p)!, price)
/** 仓位线这一行上命中 id 以 suffix 结尾的横坐标。 */
const xs = (page: Page, y: number, suffix: string) =>
  page.evaluate(
    ([py, end]) => {
      const chart = window.panelHarness.chart()!
      const out: number[] = []
      for (let x = 0; x < chart.element.clientWidth; x += 1)
        if (chart.hitAt(x, py as number)?.endsWith(end as string)) out.push(x)
      return out
    },
    [y, suffix] as const,
  )
const lines = (page: Page) => page.getByRole('list', { name: '图上的交易线' })
const settings = (page: Page, patch: Record<string, unknown>) =>
  page.evaluate((next) => window.panelHarness.settings(next as never), patch)
/** 仓位线那一行（上下各 3 像素）里品红的像素数：仓位线颜色设成 #ff00ff 后，画出来的线与名字块就是它。 */
const magentaOnRow = async (page: Page, y: number) => {
  await frames(page)
  return (await scan(page, 0, { x0: 0, x1: 900, y0: y - 3, y1: y + 3 }, MAGENTA)).hits
}

test.describe('图上仓位线的设置', () => {
  test('chart-position-visibility: 仓位线选隐藏就不画；「开着交易面板时显示」跟着交易面板走；颜色设置画在线上', async ({
    page,
  }) => {
    const { entry } = await openWithPosition(page)
    await settings(page, { positionColor: '#ff00ff' })
    const y = await yOf(page, entry)
    await expect.poll(() => magentaOnRow(page, y)).toBeGreaterThan(200)
    await expect(lines(page).getByRole('listitem').first()).toHaveText(/^多 1 /)

    await settings(page, { positionVisible: 'hide' })
    await expect.poll(() => magentaOnRow(page, y)).toBe(0)
    await expect(
      lines(page)
        .getByRole('listitem')
        .filter({ hasText: /^多 1/ }),
    ).toHaveCount(0)
    await expect
      .poll(() => page.evaluate(([px, py]) => window.panelHarness.chart()!.hitAt(px, py), [PLOT_X, y] as const))
      .toBe(null)

    await settings(page, { positionVisible: 'panel', showTradingPanel: false })
    await expect.poll(() => magentaOnRow(page, y)).toBe(0)
    await settings(page, { showTradingPanel: true })
    await expect.poll(() => magentaOnRow(page, y)).toBeGreaterThan(200)
  })

  test('chart-position-offset: 标签偏移把标签条从价格轴往左挪；底色设置画在第二段上', async ({ page }) => {
    const { entry } = await openWithPosition(page)
    const y = await yOf(page, entry)
    await expect.poll(async () => (await xs(page, y, ':close')).length).toBeGreaterThan(0)
    const before = (await xs(page, y, ':close')).at(-1)!
    await settings(page, { positionOffset: 120, positionBackground: '#0000ff' })
    await frames(page)
    await expect.poll(async () => before - ((await xs(page, y, ':close')).at(-1) ?? before)).toBe(120)
    // 第二段（盈亏）的底是纯蓝：在 ✕ 左边、标签条那一行里
    const close = await xs(page, y, ':close')
    const blue = await scan(page, 0, { x0: close[0] - 80, x1: close[0], y0: y - 6, y1: y + 6 }, near('#0000ff'))
    expect(blue.hits).toBeGreaterThan(100)
  })

  test('chart-position-pnl-click: 点仓位标签，盈亏在金额、跳数、百分比、隐藏之间循环', async ({ page }) => {
    const { entry } = await openWithPosition(page)
    const y = await yOf(page, entry)
    const first = lines(page).getByRole('listitem').first()
    await expect(first).toHaveText(/^多 1 [−+]?[\d,]+\.\d{2,} USDT$/)
    const box = (await page.locator('.kc-live-chart').boundingBox())!
    const clickTag = async () => {
      const tag = await xs(page, y, ':tag')
      expect(tag.length).toBeGreaterThan(10)
      await page.mouse.click(box.x + tag[2], box.y + y)
    }
    await clickTag()
    await expect(first).toHaveText(/^多 1 [−+]?[\d,]+(\.\d)? 跳$/)
    await clickTag()
    await expect(first).toHaveText(/^多 1 [−+]?[\d,]+\.\d{2}%$/)
    await clickTag()
    await expect(first).toHaveText(/^多 1\s*$/)
    // 隐藏后名字块还能点，再点回到金额
    await clickTag()
    await expect(first).toHaveText(/USDT$/)
  })
})
