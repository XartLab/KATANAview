// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, openPanel, setTime } from './support'

// 风险看板（#338）：真页面里设两条限额后，格子按「越限在前」排；亏过日亏限额后整格边框变红、条满格、底行写账户被限额锁住；
// 全局交易锁锁上，底行另写交易锁（两种锁是两回事）。亏损靠高佣金做出来（同 loss-limits.spec.ts）。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const QTY = '0.01'
const RED = 'rgb(255, 90, 90)' // --signal-red

const startReplay = (page: Page) => page.evaluate((s) => window.panelHarness.replay(s, 10, 'harness', 'all'), START)
const netQty = (page: Page, account: string) =>
  page.evaluate((id) => (window.agent!.execution.positions(id) as { qty: string }[])[0]?.qty ?? '0', account)

const setLimit = (page: Page, account: string, kind: string, value: string) =>
  page.evaluate(
    async ([id, k, v]) => {
      const result = await window.panelHarness.execution.risk.action({
        type: 'limit.set',
        limit: { kind: k as 'dailyLoss', accountId: id, value: v, action: 'reduceOnly', lossThreshold: null },
        confirmed: true,
      })
      if (!result.ok) throw new Error(result.message)
    },
    [account, kind, value],
  )

test.describe('风险看板', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1900, height: 780 })
  })

  test('risk-board-flow: 没限额写空态 → 设两条限额出格子 → 亏过日亏限额：越限的排第一、整格边框红、条满格、底行写锁 → 全局交易锁另写', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'riskBoard', width: 1000, height: 600 })
    const pane = page.locator('#pane')
    await expect(pane.getByRole('heading', { name: '还没有账户' })).toBeVisible()
    await startReplay(page)
    const account = await page.evaluate(async () => {
      const result = await window.panelHarness.execution.openReplayAccount({
        name: '回放账户',
        instrument: 'SIM1USDT-PERP.SIM',
        currency: 'USDT',
        initialCash: '10000',
        commissionRate: '0.01',
      })
      if (!result.ok) throw new Error(result.message)
      return result.id!
    })
    await expect(pane.getByRole('heading', { name: '还没有限额' })).toBeVisible()

    // 两条限额：最大笔数在先，日亏在后；都还没动，按原顺序，正常
    await setLimit(page, account, 'maxTrades', '5')
    await setLimit(page, account, 'dailyLoss', '5')
    const cells = pane.getByRole('list', { name: '限额' }).getByRole('listitem')
    await expect(cells).toHaveCount(2)
    await expect(pane.getByTestId('cell-dailyLoss-A')).toContainText('正常 0%')
    await expect(pane.getByTestId('cell-dailyLoss-A')).toContainText('当前 · 估算')
    await expect(pane.getByTestId('cell-maxTrades-A')).toContainText('限额 5 笔')

    // 往返一次：手续费超过 5 USDT
    await page.evaluate(
      ([id, qty]) =>
        window.panelHarness.execution.place({
          account: id,
          instrument: 'SIM1USDT-PERP.SIM',
          side: 'buy',
          type: 'market',
          qty,
        }),
      [account, QTY],
    )
    await setTime(page, FIXED_TIME + 24_000)
    await expect.poll(() => netQty(page, account), { timeout: 30_000 }).toBe(QTY)
    await page.evaluate((id) => window.panelHarness.execution.close(id, 'SIM1USDT-PERP.SIM'), account)
    await setTime(page, FIXED_TIME + 30_000)
    await expect.poll(() => netQty(page, account), { timeout: 30_000 }).toBe('0')

    const loss = pane.getByTestId('cell-dailyLoss-A')
    await expect(loss).toContainText('越限')
    await expect(loss).toContainText('只许减仓 · 已锁')
    await expect(loss).toHaveCSS('border-top-color', RED)
    await expect(loss.getByRole('meter')).toHaveAttribute('aria-valuenow', '100')
    // 越限的排第一
    await expect(cells.first()).toHaveAttribute('data-testid', 'cell-dailyLoss-A')
    // 笔数 1 / 5：正常，边框不是红
    await expect(pane.getByTestId('cell-maxTrades-A')).toContainText('正常 20%')
    await expect(pane.getByTestId('cell-maxTrades-A')).not.toHaveCSS('border-top-color', RED)
    // 底行：账户被限额锁住；全局交易锁没锁
    await expect(pane.getByRole('status').filter({ hasText: '只许减仓' })).toContainText(
      'A 账户只许减仓 · 日亏限额越限',
    )
    await expect(pane).toContainText('交易锁：未锁')
    await expect(pane).toContainText('越限 1 · 接近 0')

    // 全局交易锁：另一回事，另写一行
    await page.evaluate(() => window.panelHarness.execution.setLocked(true))
    await expect(pane).toContainText('交易锁：已锁定，只许减仓')
    await expect(pane.getByRole('status').filter({ hasText: '只许减仓' })).toBeVisible()

    // 底行的链接：请求打开风险管理面板
    await pane.getByRole('button', { name: '在风险管理里设置限额' }).click()
    expect(await page.evaluate(() => window.panelHarness.shownPanels)).toEqual(['riskManager'])
  })
})
