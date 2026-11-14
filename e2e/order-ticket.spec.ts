// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, SIM3, openPanel, setTime } from './support'

// 下单面板重做（#387 界面第一刀，第三版对齐稿）：卖出 | 买入两块选方向、市价 / 限价 / 条件三个页签、价量框的 − / +、
// 估算块、止盈止损开关与「计划：风险 · 盈亏比 R」、提交钮两行、确认框（一键交易关着时弹）、交易锁着时下不了。
// 回放账户在测试台里经 Gateway 开，价格来自测试车道的模拟行情（回放走到 FIXED_TIME + 24 秒，有了最新价）。
// 断言的都是用户看得到的：面板里的字、按钮可不可点、确认框；下没下单看 Gateway 的订单。

async function openTicket(page: Page, symbol = SIM1) {
  await page.setViewportSize({ width: 420, height: 1000 })
  await openPanel(page, { kind: 'orderTicket', symbol, width: 320, height: 960 })
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), FIXED_TIME - 3_600_000)
  const account = await page.evaluate(async (instrument) => {
    const result = await window.panelHarness.execution.openReplayAccount({
      name: '回放',
      instrument,
      currency: 'USDT',
      initialCash: '100000',
      commissionRate: '0.0004',
    })
    if (!result.ok) throw new Error(result.message)
    return result.id!
  }, symbol)
  await setTime(page, FIXED_TIME + 24_000)
  const pane = page.locator('#pane')
  await expect(pane.getByRole('group', { name: '方向' })).not.toContainText('—', { timeout: 20_000 })
  // 最新价（按 0.1 的价位），后面的价都从它算
  const last = await page.evaluate(([id, ref]) => window.panelHarness.execution.quote(id, ref), [
    account,
    symbol,
  ] as const)
  return { pane, account, last: Number(last) }
}

const orders = (page: Page, account: string) =>
  page.evaluate(
    (id) =>
      window.agent!.execution.orders({ account: id }) as {
        side: string
        type: string
        qty: string
        price: string | null
      }[],
    account,
  )

test('order-ticket-plan: 限价、止盈止损开着，面板写出赚多少、亏多少和几 R；确认框里是同一张单，确认后才下', async ({
  page,
}) => {
  const { pane, account, last } = await openTicket(page)
  const entry = (Math.round(last * 10) / 10 - 50).toFixed(1)
  await pane.getByRole('button', { name: '限价', exact: true }).click()
  await pane.getByLabel('限价', { exact: true }).fill(entry)
  await pane.getByLabel('数量', { exact: true }).fill('2')
  await pane.getByRole('switch', { name: '设止盈' }).click()
  await pane.getByLabel('止盈', { exact: true }).fill((Number(entry) + 30).toFixed(1))
  await expect(pane).toContainText('+60.00 USDT')
  await expect(pane).toContainText('计划：开止损才算得出风险和 R')
  await pane.getByRole('switch', { name: '设止损' }).click()
  // 止损开着但没填价：不下单，写原因（不会悄悄变成一张没有止损的单）
  await pane.getByRole('button', { name: /^买入 SIM1USDT\.P/ }).click()
  await expect(pane).toContainText('填止损价，或者关掉止损')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await pane.getByLabel('止损', { exact: true }).fill((Number(entry) - 10).toFixed(1))
  await expect(pane).toContainText('−20.00 USDT')
  await expect(pane.getByRole('status').filter({ hasText: '计划' })).toHaveText('计划：风险 −20.00 USDT · 盈亏比 3.00R')
  // 估算块：名义价值 = 价 × 数量（合约面值 1）
  await expect(pane.getByRole('region', { name: '估算' })).toContainText(
    (Number(entry) * 2).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  )
  // 提交钮两行：方向 + 品种，数量 @ 价 · 类型
  const submit = pane.getByRole('button', { name: /^买入 SIM1USDT\.P/ })
  await expect(submit).toContainText(
    `2 @ ${Number(entry).toLocaleString('en-US', { minimumFractionDigits: 1 })} · 限价`,
  )

  // 一键交易关着（默认）：先弹确认框；取消就什么都没下
  await submit.click()
  const confirm = page.getByRole('dialog', { name: '确认买入 SIM1USDT.P' })
  await expect(confirm).toContainText('计划：风险 −20.00 USDT · 盈亏比 3.00R')
  await confirm.getByRole('button', { name: '取消' }).click()
  await expect(confirm).toBeHidden()
  expect(await orders(page, account)).toEqual([])
  await submit.click()
  await confirm.getByRole('button', { name: '买入', exact: true }).click()
  await expect(pane).toContainText(
    `已提交：买 2 · 限价 @${entry}（止盈 ${(Number(entry) + 30).toFixed(1)}，止损 ${(Number(entry) - 10).toFixed(1)}）`,
  )
  // 入场单挂着（止盈止损跟着它进了 Gateway，订单表里另有两行）
  expect(await orders(page, account)).toContainEqual(
    expect.objectContaining({ side: 'buy', type: 'limit', qty: '2', price: entry }),
  )
})

test('order-ticket-sides-and-steps: 选卖出提交钮跟着变；− / + 按 0.1 的价位走；条件单不带止盈止损', async ({
  page,
}) => {
  const { pane } = await openTicket(page)
  await pane
    .getByRole('group', { name: '方向' })
    .getByRole('button', { name: /^卖出/ })
    .click()
  await expect(pane.getByRole('group', { name: '方向' }).getByRole('button', { name: /^卖出/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(pane.getByRole('button', { name: /^卖出 SIM1USDT\.P/ })).toContainText('@ 市价')
  await pane.getByRole('button', { name: '限价', exact: true }).click()
  const price = pane.getByLabel('限价', { exact: true })
  await price.fill('100.13')
  await pane.getByRole('button', { name: '限价加一格' }).click()
  await expect(price).toHaveValue('100.2')
  await pane.getByRole('button', { name: '限价加一格' }).click()
  await expect(price).toHaveValue('100.3')
  await price.press('ArrowDown')
  await expect(price).toHaveValue('100.2')

  await pane.getByRole('button', { name: '条件', exact: true }).click()
  await expect(pane.getByLabel('触发价', { exact: true })).toBeVisible()
  await expect(pane).toContainText('条件单不带止盈止损')
  await expect(pane.getByRole('switch', { name: '设止盈' })).toBeDisabled()
  // 止损限价：提交钮上触发价和限价都写出来（确认框第一行是同一句）
  await pane.getByRole('combobox', { name: '条件单类型' }).click()
  await page.getByRole('option', { name: '止损限价' }).click()
  await pane.getByLabel('触发价', { exact: true }).fill('105')
  await pane.getByLabel('限价', { exact: true }).fill('100')
  await expect(pane.getByRole('button', { name: /^卖出 SIM1USDT\.P/ })).toContainText(
    '@ 触发 105.0 限价 100.0 · 止损限价',
  )
})

test('order-ticket-one-tap-and-lock: 一键交易打开不弹确认直接下；交易锁着（只许减仓）时开仓单被服务拒、写原因、不多出委托', async ({
  page,
}) => {
  const { pane, account } = await openTicket(page)
  await page.evaluate(() => window.panelHarness.setOneTap(true))
  await pane.getByLabel('数量', { exact: true }).fill('0.01')
  await pane.getByRole('button', { name: /^买入 SIM1USDT\.P/ }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(pane).toContainText('已提交：买 0.01 · 市价')
  expect(await orders(page, account)).toHaveLength(1)

  await page.evaluate(() => window.panelHarness.execution.setLocked(true))
  await expect(pane).toContainText('交易已锁定：开仓、加仓、反手会被拒，只能减仓')
  await pane.getByRole('button', { name: /^买入 SIM1USDT\.P/ }).click()
  await expect(pane).toContainText('交易已锁定，只许减仓：这个动作会增加敞口')
  expect(await orders(page, account)).toHaveLength(1)
})

// 估算块里一项的数值（去掉千分位）
const estimateOf = async (pane: ReturnType<Page['locator']>, label: string) => {
  const row = pane.getByRole('region', { name: '估算' }).locator('.kc-ot-est-row').filter({ hasText: label })
  return Number((await row.locator('.kc-ot-est-value').innerText()).replace(/,/g, ''))
}

test('order-ticket-leverage: 永续上点「20x」改到 10x，所需保证金翻倍；现货没有这一行', async ({ page }) => {
  const { pane } = await openTicket(page)
  await pane.getByLabel('数量', { exact: true }).fill('2')
  const lever = pane.locator('.kc-ot-leverage')
  await expect(lever).toContainText('全仓')
  await expect.poll(() => estimateOf(pane, '所需保证金')).toBeGreaterThan(0)
  const before = await estimateOf(pane, '所需保证金')
  const leverage = Number((await lever.getByRole('button').last().innerText()).replace('x', ''))
  expect(before).toBeGreaterThan(0)
  await lever.getByRole('button', { name: `${leverage}x` }).click()
  const dialog = page.getByRole('dialog', { name: '保证金模式与杠杆' })
  await dialog.getByRole('spinbutton', { name: '杠杆倍数' }).fill(String(leverage / 2))
  await dialog.getByRole('spinbutton', { name: '杠杆倍数' }).press('Enter')
  await dialog.getByRole('button', { name: '确定' }).click()
  await expect(dialog).toBeHidden()
  await expect(lever).toContainText(`${leverage / 2}x`)
  await expect.poll(() => estimateOf(pane, '所需保证金')).toBeCloseTo(before * 2, 1)
})

test('order-ticket-leverage-spot: 现货品种上没有保证金模式与杠杆这一行', async ({ page }) => {
  const { pane } = await openTicket(page, SIM3)
  await expect(pane.getByRole('region', { name: '估算' })).toContainText('名义价值')
  // 保证金设置在服务里异步读（去抖 200 毫秒）：等过这一段，没有这一行才算数（永续那条用例等得到它）
  // browser-practice-allow fixed-wait: 负向断言，证明去抖读取结束后这一行仍然不出现，没有「没发生」的状态可等
  await page.waitForTimeout(800)
  await expect(pane.locator('.kc-ot-leverage')).toHaveCount(0)
  await expect(pane.getByRole('region', { name: '估算' })).not.toContainText('所需保证金')
})

test('order-ticket-leverage-locked: 交易锁着时打开弹层，确定按钮不可用并写明原因', async ({ page }) => {
  const { pane } = await openTicket(page)
  await page.evaluate(() => window.panelHarness.execution.setLocked(true))
  await expect(pane).toContainText('交易已锁定')
  await pane.locator('.kc-ot-leverage').getByRole('button').last().click()
  const dialog = page.getByRole('dialog', { name: '保证金模式与杠杆' })
  await expect(dialog).toContainText('交易已锁定：先在顶栏解锁')
  await dialog.getByRole('spinbutton', { name: '杠杆倍数' }).fill('3')
  await dialog.getByRole('spinbutton', { name: '杠杆倍数' }).press('Enter')
  await expect(dialog.getByRole('button', { name: '确定' })).toBeDisabled()
})

test('order-ticket-qty-pct: 滑块拖到 50%，下单数量 = 可用保证金 × 50% × 杠杆 ÷ 价（向下取整到最小下单量）', async ({
  page,
}) => {
  const { pane, account, last } = await openTicket(page)
  await page.evaluate(() => window.panelHarness.setOneTap(true))
  const leverage = Number(
    (await pane.locator('.kc-ot-leverage').getByRole('button').last().innerText()).replace('x', ''),
  )
  // 下单前的可用保证金：向服务问一张单的估算（和面板读的同一个来源）
  const available = await page.evaluate(
    async ([id, instrument]) => {
      const asked = await window.panelHarness.execution.margin.estimate({
        account: id,
        instrument,
        side: 'buy',
        type: 'market',
        qty: '1',
      })
      if (!asked.ok || !('estimate' in asked) || !asked.estimate.availableBefore) throw new Error('没有可用保证金')
      return asked.estimate.availableBefore
    },
    [account, SIM1] as const,
  )
  const slider = pane.getByRole('slider', { name: '数量占可用额的百分比' })
  await expect(slider).toBeEnabled({ timeout: 10_000 })
  await slider.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(pane.getByLabel('百分比读数')).toHaveText('50%')
  const step = 0.00001
  const expected = (Math.floor((Number(available) * 0.5 * leverage) / last / step + 1e-9) * step).toFixed(5)
  await expect(pane.getByLabel('数量', { exact: true })).toHaveValue(expected.replace(/\.?0+$/, ''))
  await pane.getByRole('button', { name: /^买入 SIM1USDT\.P/ }).click()
  await expect(pane).toContainText('已提交')
  const [order] = await orders(page, account)
  expect(Number(order.qty)).toBeCloseTo(Number(expected), 5)
  // 手动改数量，读数跟着变（落在档位之间）
  await pane.getByLabel('数量', { exact: true }).fill((Number(expected) / 2).toFixed(5))
  await expect(pane.getByLabel('百分比读数')).toHaveText('25%')
})

test('order-ticket-qty-pct-zero: 按币填，滑块拖到 50% 再拖回 0%，不锁死，还能再拖起来（#1757 审查）', async ({
  page,
}) => {
  const { pane } = await openTicket(page)
  await pane.getByRole('combobox', { name: '数量单位' }).click()
  await page.getByRole('option', { name: '币', exact: true }).click()
  const slider = pane.getByRole('slider', { name: '数量占可用额的百分比' })
  await expect(slider).toBeEnabled({ timeout: 10_000 })
  await slider.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(pane.getByLabel('百分比读数')).toHaveText('50%')
  // 0% 时数量换算不出会下的量，请求不成立、估算问不了；可用额不能跟着没了
  await page.keyboard.press('Home')
  await expect(pane.getByLabel('百分比读数')).toHaveText('0%')
  // 估算读数变成「—」说明这张空单的估算已经重问过（有去抖），这时滑块还得是能拖的
  await expect(pane.getByText('所需保证金').locator('..')).toContainText('—')
  await expect(slider).toBeEnabled()
  await page.keyboard.press('ArrowRight')
  await expect(pane.getByLabel('百分比读数')).toHaveText('25%')
})

test('order-ticket-qty-unit: 永续的单位有张 / 币 / 名义价值 / 保证金；按名义价值填，小字写实际下单量，下的单就是它', async ({
  page,
}) => {
  const { pane, account, last } = await openTicket(page)
  await page.evaluate(() => window.panelHarness.setOneTap(true))
  const unit = pane.getByRole('combobox', { name: '数量单位' })
  await unit.click()
  await expect(page.getByRole('option')).toHaveText(['张', '币', '名义价值 USDT', '保证金 USDT'])
  await page.getByRole('option', { name: '名义价值 USDT' }).click()
  // 按 2 倍最新价（约 2 张）的名义价值填：实际下单量是向下取整到最小下单量的张数
  const notional = (last * 2 + 7).toFixed(2)
  await pane.getByLabel('数量', { exact: true }).fill(notional)
  const hint = pane.locator('.kc-ot-qty-hint')
  await expect(hint).toContainText('实际下单')
  const shown = Number((await hint.innerText()).match(/实际下单 ([\d.]+) 张/)![1])
  expect(shown).toBeCloseTo(Number(notional) / last, 4)
  expect(shown).toBeLessThanOrEqual(Number(notional) / last)
  await pane.getByRole('button', { name: /^买入 SIM1USDT\.P/ }).click()
  await expect(pane).toContainText('已提交')
  const [order] = await orders(page, account)
  expect(Number(order.qty)).toBe(shown)
})

test('order-ticket-qty-unit-switch: 切单位把已填的数按价格和杠杆换算；现货的单位里没有「张」和「保证金」', async ({
  page,
}) => {
  const { pane, last } = await openTicket(page)
  await pane.getByLabel('数量', { exact: true }).fill('2')
  const leverage = Number(
    (await pane.locator('.kc-ot-leverage').getByRole('button').last().innerText()).replace('x', ''),
  )
  await expect(pane.locator('.kc-ot-leverage')).toBeVisible()
  await pane.getByRole('combobox', { name: '数量单位' }).click()
  await page.getByRole('option', { name: '保证金 USDT' }).click()
  const margin = Number(await pane.getByLabel('数量', { exact: true }).inputValue())
  expect(margin).toBeCloseTo((2 * last) / leverage, 1)
  await pane.getByRole('combobox', { name: '数量单位' }).click()
  await page.getByRole('option', { name: '张' }).click()
  expect(Number(await pane.getByLabel('数量', { exact: true }).inputValue())).toBeCloseTo(2, 1)
})

test('order-ticket-qty-unit-spot: 现货的数量单位只有币和名义价值', async ({ page }) => {
  const { pane } = await openTicket(page, SIM3)
  await pane.getByRole('combobox', { name: '数量单位' }).click()
  await expect(page.getByRole('option')).toHaveText(['币', '名义价值 USDT'])
})

test('order-ticket-tif: 回放账户的更多设置里有效期只有 GTC，写明原因、不能选；市价单没有这一块', async ({ page }) => {
  const { pane } = await openTicket(page)
  // 市价单（默认）没有有效期
  await expect(pane.getByRole('button', { name: '更多设置' })).toHaveCount(0)
  await pane.getByRole('button', { name: '限价', exact: true }).click()
  await pane.getByRole('button', { name: '更多设置' }).click()
  await expect(pane.getByText('GTC（回放账户只支持 GTC）')).toBeVisible()
  // 选项来自网关：回放场所只报 GTC，所以没有下拉可选
  await expect(pane.getByRole('combobox', { name: '有效期' })).toHaveCount(0)
})
