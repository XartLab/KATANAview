// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 保护仓位（#1732 F3）：仓位簿叶行行尾 ✎ 与右键「保护仓位…」打开保护框，确认后经网关挂保护单。
// 断言用户看到的：止损列的价、订单里有没有新单、手工账户的 ✎ 灰着写原因。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const REPLAY = 'SIM1USDT-PERP.SIM'
const DAY = Date.UTC(2026, 9, 7)

/** 回放账户「回放账户」经网关市价买进 0.01，等成交；返回账户 id、成交附近的价。 */
async function seedReplay(page: Page) {
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), START)
  const account = await page.evaluate(async (instrument) => {
    const opened = await window.panelHarness.execution.openReplayAccount({
      name: '回放账户',
      instrument,
      currency: 'USDT',
      initialCash: '10000',
    })
    if (!opened.ok) throw new Error(opened.message)
    return opened.id!
  }, REPLAY)
  await page.evaluate(
    ([id, instrument]) =>
      window.panelHarness.execution.place({ account: id, instrument, side: 'buy', type: 'market', qty: '0.01' }),
    [account, REPLAY],
  )
  await setTime(page, FIXED_TIME + 24_000)
  await expect
    .poll(
      () => page.evaluate((id) => (window.agent!.execution.positions(id) as { qty: string }[])[0]?.qty ?? '0', account),
      { timeout: 30_000 },
    )
    .toBe('0.01')
  const avg = await page.evaluate(
    (id) => (window.agent!.execution.positions(id) as { avgPrice: string }[])[0].avgPrice,
    account,
  )
  return { account, avg: Number(avg) }
}

/** 手工账户「主账户」持有 SIM1 3 张（台账里没有场所，不能挂保护单）。 */
async function seedManual(page: Page) {
  await page.evaluate(
    async ({ ref, time }) => {
      const h = window.panelHarness
      const made = (await h.ledgerAction({ type: 'account.create', name: '主账户', currency: 'USDT' })) as {
        id: string
      }
      await h.ledgerAction({
        type: 'instrument.upsert',
        spec: {
          ref,
          kind: 'linear',
          base: 'SIM1',
          quote: 'USDT',
          tickSize: '0.1',
          contractSize: '1',
          qtyStep: '0.001',
        },
      })
      await h.ledgerAction({
        type: 'trade.add',
        account: made.id,
        trades: [{ instrument: ref, side: 'buy', qty: '3', price: '100', time }],
      })
    },
    { ref: SIM1, time: DAY },
  )
}

const tree = (page: Page) => page.getByRole('treegrid')
const rows = (page: Page) =>
  tree(page)
    .getByRole('row')
    .filter({ has: page.getByRole('gridcell') })
const clean = (text: string) => text.replace(/\s+/g, ' ').trim()
const column = async (page: Page, name: string) =>
  (await tree(page).getByRole('columnheader').allInnerTexts()).map(clean).findIndex((text) => text.startsWith(name))
const cell = (row: Locator, index: number) => row.getByRole('gridcell').nth(index)
const liveOrders = (page: Page, id: string) =>
  page.evaluate(
    async (account) =>
      ((await window.panelHarness.ledgerQuery({ kind: 'orders', account })) as { state: string }[]).filter(
        (order) => order.state === 'working' || order.state === 'partial',
      ).length,
    id,
  )

async function open(page: Page) {
  await openPanel(page, {
    kind: 'positions',
    symbol: null,
    group: 'A',
    width: 1500,
    height: 380,
    settings: { view: 'symbolAccount' },
  })
}

test.describe('保护仓位', () => {
  test('position-protect-edit: 点 ✎ 开止损填价，确认后止损列显示这个价；放弃什么都不变', async ({ page }) => {
    await open(page)
    const { account, avg } = await seedReplay(page)
    // 品种×账户：SIM1 分组 + 回放账户叶行
    await expect(rows(page)).toHaveCount(2)
    const leaf = rows(page).nth(1)
    await expect(leaf).toContainText('回放账户')
    const sl = await column(page, '止损')
    await expect(cell(leaf, sl)).toHaveText('—')

    const stop = (Math.round(avg * 0.8 * 10) / 10).toFixed(1)
    // 先放弃：填了价也不下单
    await leaf.getByRole('button', { name: /^保护仓位：/ }).click()
    const dialog = page.getByRole('dialog', { name: '保护仓位' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('group', { name: '止损' }).getByRole('checkbox').click()
    await dialog.getByRole('textbox', { name: '止损价' }).fill(stop)
    await expect(dialog.getByText(/^距均价 −[\d,.]+ 跳$/)).toBeVisible()
    await dialog.getByRole('button', { name: '放弃' }).click()
    await expect(dialog).toBeHidden()
    expect(await liveOrders(page, account)).toBe(0)
    await expect(cell(leaf, sl)).toHaveText('—')

    // 再从右键打开，确认：止损列写这个价，订单里多一张止损单
    await leaf.click({ button: 'right' })
    await page.getByRole('menuitem', { name: '保护仓位…' }).click()
    await expect(dialog).toBeVisible()
    await dialog.getByRole('group', { name: '止损' }).getByRole('checkbox').click()
    await dialog.getByRole('textbox', { name: '止损价' }).fill(stop)
    await dialog.getByRole('button', { name: '确认' }).click()
    await expect(dialog).toBeHidden()
    await expect(cell(leaf, sl)).toHaveText(Number(stop).toLocaleString('en-US', { minimumFractionDigits: 1 }))
    await expect.poll(() => liveOrders(page, account)).toBe(1)

    // 「设为开仓价」把止损价框填成均价（按价位取整）
    await leaf.getByRole('button', { name: /^保护仓位：/ }).click()
    await dialog.getByRole('button', { name: '设为开仓价' }).click()
    const filled = Number(await dialog.getByRole('textbox', { name: '止损价' }).inputValue())
    expect(Math.abs(filled - avg)).toBeLessThanOrEqual(0.1)
    await dialog.getByRole('button', { name: '放弃' }).click()
  })

  test('position-protect-disabled: 手工账户的 ✎ 灰着，悬停写原因，点了不开框', async ({ page }) => {
    await open(page)
    await seedManual(page)
    await expect(rows(page)).toHaveCount(2)
    const pencil = rows(page)
      .nth(1)
      .getByRole('button', { name: /^保护仓位：/ })
    await expect(pencil).toHaveAttribute('aria-disabled', 'true')
    await expect(pencil).toHaveAttribute('title', /手工 \/ 导入账户/)
    await pencil.click({ force: true })
    await expect(page.getByRole('dialog', { name: '保护仓位' })).toHaveCount(0)
  })
  test('position-protect-breakeven: 右键「保本」把止损设在开仓均价（按价位取整），止损列显示这个价', async ({
    page,
  }) => {
    await open(page)
    const { account, avg } = await seedReplay(page)
    await expect(rows(page)).toHaveCount(2)
    const leaf = rows(page).nth(1)
    const sl = await column(page, '止损')
    // 多头保本要现价在均价上方：模拟行情是时间的纯函数，往前拨到涨过均价为止
    const last = () =>
      page.evaluate(
        (id) => Number((window.agent!.execution.positions(id) as { last: string | null }[])[0].last),
        account,
      )
    let at = FIXED_TIME + 24_000
    for (let step = 0; step < 40 && (await last()) <= avg + 0.1; step++) {
      at += 30_000
      await setTime(page, at)
    }
    expect(await last()).toBeGreaterThan(avg + 0.1)
    await leaf.click({ button: 'right' })
    await page.getByRole('menuitem', { name: '保本（止损移到开仓价）' }).click()
    const expected = Math.ceil(avg * 10 - 1e-9) / 10
    await expect(cell(leaf, sl)).toHaveText(expected.toLocaleString('en-US', { minimumFractionDigits: 1 }))
    await expect(page.getByRole('status').filter({ hasText: '止损已移到开仓价' })).toHaveCount(1)
  })
})
