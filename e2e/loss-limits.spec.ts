// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, corruptRiskStorage, openPanel, setTime } from './support'

// 风险管理（亏损限额，#338）：真页面里在面板设日亏限额并确认 → 在回放账户上亏过限额 → 再下开仓单被拒并写清原因 → 放宽进待生效（旧限额照样管用）→ 收紧立即生效。
// 亏损靠高佣金做出来：佣金 1%，0.01 张的往返手续费约 12 USDT，行情的涨跌在几美元的量级，所以日亏限额 5 USDT 必然越限。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const QTY = '0.01'

const startReplay = (page: Page) => page.evaluate((s) => window.panelHarness.replay(s, 10, 'harness', 'all'), START)
const netQty = (page: Page, account: string) =>
  page.evaluate((id) => (window.agent!.execution.positions(id) as { qty: string }[])[0]?.qty ?? '0', account)
const orderCount = (page: Page) =>
  page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'orders' }).then((rows) => rows.length))

async function openAccount(page: Page, name: string) {
  return page.evaluate(async (n) => {
    const result = await window.panelHarness.execution.openReplayAccount({
      name: n,
      instrument: 'SIM1USDT-PERP.SIM',
      currency: 'USDT',
      initialCash: '10000',
      commissionRate: '0.01',
    })
    if (!result.ok) throw new Error(result.message)
    return result.id!
  }, name)
}

async function roundTrip(page: Page, account: string) {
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
}

test.describe('风险管理面板', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1900, height: 780 })
  })

  test('loss-limits-flow: 设日亏限额并确认 → 亏过限额 → 开仓单被拒并写原因 → 放宽待生效、旧限额照管用 → 收紧立即生效', async ({
    page,
  }) => {
    await openPanel(page, {
      kind: 'riskManager',
      width: 1000,
      height: 700,
      peer: { kind: 'orderTicket', settings: {} },
    })
    const pane = page.locator('#pane')
    const ticket = page.locator('#pane2')
    await startReplay(page)
    const account = await openAccount(page, '回放账户')
    await expect(pane.getByRole('region', { name: '回放账户 的限额' })).toBeVisible()
    await expect(pane).toContainText('这个账户还没有限额')

    // 设日亏限额：填 → 确认页（新增，立即生效）→ 确认设置
    await pane.getByRole('button', { name: '给回放账户添加限额' }).click()
    const dialog = page.getByRole('dialog', { name: /添加限额/ })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('spinbutton', { name: '日亏限额额度' }).fill('5')
    await dialog.getByRole('button', { name: /下一步/ }).click()
    await expect(dialog).toContainText('新增限额，确认后立即生效')
    await dialog.getByRole('button', { name: '确认设置' }).click()
    await expect(dialog).toBeHidden()
    const row = pane.getByTestId('limit-dailyLoss')
    await expect(row).toContainText('5.00 USDT')
    await expect(row).toContainText('正常')
    await expect(pane.getByRole('meter', { name: '日亏限额使用度' })).toHaveAttribute('aria-valuenow', '0')

    // 亏过限额：往返一次，手续费就超过 5 USDT
    await roundTrip(page, account)
    await expect(row).toContainText('已触发')
    await expect(row).toContainText('只许减仓')
    await expect(pane.getByRole('meter', { name: '日亏限额使用度' })).toHaveAttribute('aria-valuenow', '100')
    await expect(pane.getByRole('img', { name: '账户被限额锁住' })).toBeVisible()
    await expect(row.getByText('估算')).toBeVisible()

    // 下单面板里再开仓：被拒，写清哪条限额、状态、几点解除；台账里不多一张订单
    const before = await orderCount(page)
    await ticket.getByLabel('数量', { exact: true }).fill(QTY)
    await ticket.getByRole('button', { name: /^买入 SIM1/ }).click()
    await expect(ticket).toContainText('风控只许减仓')
    await expect(ticket).toContainText('日亏限额 5 USDT')
    await expect(ticket).toContainText('解除')
    expect(await orderCount(page)).toBe(before)

    // 放宽：进待生效，旧限额继续管用（再下单仍被拒）
    await row.getByRole('button', { name: '改日亏限额' }).click()
    const edit = page.getByRole('dialog', { name: /改限额/ })
    await edit.getByRole('spinbutton', { name: '日亏限额额度' }).fill('100')
    await edit.getByRole('button', { name: /下一步/ }).click()
    await expect(edit.getByTestId('cooldown-note')).toContainText('冷却 24 小时')
    await expect(edit.getByTestId('cooldown-note')).toContainText('旧限额继续管用')
    await edit.getByRole('button', { name: '确认设置' }).click()
    await expect(edit).toBeHidden()
    await expect(pane).toContainText('放宽待生效')
    await expect(pane).toContainText(/剩 2[34]:\d\d:\d\d/)
    await expect(row).toContainText('5.00 USDT')
    await expect(pane.getByRole('button', { name: '确认放宽生效' })).toBeDisabled()
    await ticket.getByRole('button', { name: /^买入 SIM1/ }).click()
    await expect(ticket).toContainText('日亏限额 5 USDT')
    expect(await orderCount(page)).toBe(before)

    // 收紧：立即生效，同时把待生效的放宽作废
    await row.getByRole('button', { name: '改日亏限额' }).click()
    const tighten = page.getByRole('dialog', { name: /改限额/ })
    await tighten.getByRole('spinbutton', { name: '日亏限额额度' }).fill('2')
    await tighten.getByRole('button', { name: /下一步/ }).click()
    await expect(tighten).toContainText('收紧，确认后立即生效')
    await tighten.getByRole('button', { name: '确认设置' }).click()
    await expect(row).toContainText('2.00 USDT')
    await expect(pane).not.toContainText('放宽待生效')

    // 触发历史
    await pane.getByRole('button', { name: '触发历史' }).click()
    const history = page.getByRole('dialog', { name: '触发历史' })
    await expect(history.getByRole('row')).toHaveCount(2)
    await expect(history).toContainText('日亏限额')
  })

  test('loss-limits-confirm: 设得比今天已经亏的还小：确认页红字提醒「一生效就越限」，不确认就不写', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'riskManager', width: 1000, height: 700 })
    const pane = page.locator('#pane')
    await startReplay(page)
    const account = await openAccount(page, '回放账户')
    await roundTrip(page, account)
    await pane.getByRole('button', { name: '给回放账户添加限额' }).click()
    const dialog = page.getByRole('dialog', { name: /添加限额/ })
    await dialog.getByRole('spinbutton', { name: '日亏限额额度' }).fill('1')
    await dialog.getByRole('button', { name: /下一步/ }).click()
    await expect(dialog.getByRole('alert')).toContainText('一生效就已经越限')
    await expect(dialog.getByRole('alert')).toContainText('只许减仓')
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(pane).toContainText('这个账户还没有限额')
  })

  test('loss-limits-reset: 存储读不出来：重置要先弹确认，取消不动，确认才清空重来', async ({ page }) => {
    await openPanel(page, { kind: 'riskManager', width: 1000, height: 700 })
    await corruptRiskStorage(page, '{坏')
    // 面板每秒按时间重读一次；测试台的时间是冻住的，拨一下才会重读
    await setTime(page, FIXED_TIME + 1_000)
    const pane = page.locator('#pane')
    await expect(pane.getByRole('alert')).toContainText('风控设置读不出来')
    await pane.getByRole('button', { name: '重置风控设置' }).click()
    const dialog = page.getByRole('dialog', { name: '重置风控设置' })
    await expect(dialog).toContainText('没法撤销')
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(dialog).toBeHidden()
    await expect(pane.getByRole('alert')).toContainText('风控设置读不出来')
    await pane.getByRole('button', { name: '重置风控设置' }).click()
    await dialog.getByRole('button', { name: '确认重置' }).click()
    await expect(dialog).toBeHidden()
    await expect(pane.getByRole('alert')).toBeHidden()
  })
})
