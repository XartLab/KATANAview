// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 数据表里标了 fixed 的列横向滚动时粘在左边（#248）：账户、仓位、订单、交易四张表和交易日志的日志页，都是同一个 DataTable。
// 用窄面板逼出横向滚动条，滚到最右，按用户看到的位置断言：固定列的左边贴着滚动区的左边、整列在视口里，
// 表头和数据行一样；不固定的列已经滚走。
// 数据：一个手工账户，BTC 买 2 @100、卖 1 @110（已平一笔）、一张撤销的限价单，每张表至少有一行。

const BTC = 'BTCUSDT-PERP.BINANCE'
const DAY = Date.UTC(2026, 9, 7)

async function seed(page: Page) {
  await page.waitForFunction(() => window.panelHarness.ledger.store.state.status === 'ready')
  await page.evaluate(
    async ({ btc, day }) => {
      const act = window.panelHarness.ledgerAction
      const made = (await act({ type: 'account.create', name: '主账户', currency: 'USDT' })) as { id: string }
      await act({
        type: 'instrument.upsert',
        spec: {
          ref: btc,
          kind: 'linear',
          base: 'BTC',
          quote: 'USDT',
          tickSize: '0.1',
          contractSize: '1',
          qtyStep: '0.001',
        },
      })
      const trade = (side: 'buy' | 'sell', qty: string, price: string, minutes: number) => ({
        instrument: btc,
        side,
        qty,
        price,
        time: day + minutes * 60_000,
      })
      await act({
        type: 'trade.add',
        account: made.id,
        trades: [trade('buy', '2', '100', 1), trade('sell', '1', '110', 2)],
      })
      await act({
        type: 'order.add',
        account: made.id,
        orders: [
          {
            instrument: btc,
            side: 'buy',
            type: 'limit',
            qty: '1',
            price: '90',
            state: 'canceled',
            createdAt: day,
            comment: '没成交',
          },
        ],
      } as never)
    },
    { btc: BTC, day: DAY },
  )
}

const cases = [
  { name: '账户表', kind: 'accounts', fixed: ['状态', '账户'] },
  { name: '仓位簿', kind: 'positions', fixed: ['代码 · 名称'] },
  { name: '订单表', kind: 'orders', fixed: ['状态'] },
  { name: '交易表', kind: 'trades', fixed: ['账户'] },
  { name: '交易日志的日志页', kind: 'journal', settings: { page: 'journal' }, fixed: ['账户'] },
  { name: '交易日志的委托页', kind: 'journal', settings: { page: 'orders' }, fixed: ['状态'] },
  { name: '交易日志的成交页', kind: 'journal', settings: { page: 'executions' }, fixed: ['账户'] },
]

for (const item of cases) {
  test(`data-table-fixed: ${item.name}横向滚到最右，固定列还粘在左边`, async ({ page }) => {
    await openPanel(page, {
      kind: item.kind,
      symbol: null,
      connect: false,
      settings: item.settings,
      width: 420,
      height: 260,
    })
    await seed(page)
    const scroller = page.locator('.kc-dt-scroll')
    await expect(page.locator('.kc-dt-row').first()).toBeVisible()

    // 先确认真的有横向滚动，并且滚到了最右
    const overflow = await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(overflow).toBeGreaterThan(100)
    await scroller.evaluate((el) => {
      el.scrollLeft = el.scrollWidth
    })
    await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100)

    const area = (await scroller.boundingBox())!
    const column = (id: string) => ({
      head: page.getByRole('columnheader', { name: new RegExp(`^${id}`) }),
      cell: page.locator('.kc-dt-row').first().getByRole('gridcell'),
    })
    let stuck = 0
    for (const label of item.fixed) {
      const head = (await column(label).head.boundingBox())!
      // 固定列的左边贴着滚动区的左边（前面还有固定列时挨着它们），整列在视口里
      expect(head.x - area.x, `表头「${label}」`).toBeCloseTo(stuck, 0)
      expect(head.x + head.width, `表头「${label}」`).toBeLessThanOrEqual(area.x + area.width + 0.5)
      const index = await page
        .getByRole('columnheader')
        .evaluateAll((heads, text) => heads.findIndex((el) => (el.textContent ?? '').startsWith(text)), label)
      const cell = (await column(label).cell.nth(index).boundingBox())!
      expect(cell.x - area.x, `数据行「${label}」`).toBeCloseTo(stuck, 0)
      expect(cell.width).toBeGreaterThan(0)
      stuck += head.width
    }

    // 粘住的格子不透明，滚过去的列不会从后面透出来（滚动事件之后才加上）
    await expect
      .poll(() =>
        page
          .locator('.kc-dt-head .is-fixed, .kc-dt-row .is-fixed')
          .evaluateAll((els) =>
            els.map((el) => getComputedStyle(el).backgroundColor).every((c) => c.startsWith('rgb(')),
          ),
      )
      .toBe(true)

    // 不固定的列已经滚走了：第一个不固定的列的右边在滚动区左边之外或被固定列盖住
    const heads = page.getByRole('columnheader')
    const plain = (await heads.nth(item.fixed.length).boundingBox())!
    expect(plain.x + plain.width).toBeLessThanOrEqual(area.x + stuck + 0.5)

    // 滚回最左，列回到各自原来的位置
    await scroller.evaluate((el) => {
      el.scrollLeft = 0
    })
    await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBe(0)
    const first = (await heads.first().boundingBox())!
    expect(first.x - area.x).toBeCloseTo(0, 0)
  })
}
