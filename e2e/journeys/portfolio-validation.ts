// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator } from '@playwright/test'
import { expect } from './okx'

const data = (locator: Locator) =>
  locator.evaluateAll((nodes) => nodes.map((node) => Object.fromEntries(Object.entries((node as HTMLElement).dataset))))

export async function roundedTracking(analysis: Locator) {
  const status = analysis.getByRole('status', { name: '整手后约束核对' })
  await expect(status).toBeVisible()
  const [check] = await data(status)
  expect(Number(check.capBp)).toBe(0)
  expect(Number(check.continuousBp)).toBeLessThanOrEqual(0.00001)
  const items = await data(
    analysis.getByRole('table', { name: '整手后跟踪误差归因' }).locator('[data-contribution-bp]'),
  )
  expect(items).toHaveLength(5)
  const variance = items.reduce((sum, x) => sum + Number(x.active) * Number(x.marginal), 0)
  const bp = Math.sqrt(variance) * 10000
  expect(bp).toBeGreaterThan(0.00001)
  expect(Number(check.roundedBp)).toBeCloseTo(bp, 7)
  expect(Number(check.overBp)).toBeCloseTo(bp, 7)
  expect(items.reduce((sum, x) => sum + Number(x.contributionBp), 0)).toBeCloseTo(bp, 7)
  await expect(analysis).toContainText('按交易规则复算后超出日跟踪误差上限')
}

export async function amendRebalance(matching: Locator) {
  const button = (name: string) => matching.getByRole('button', { name, exact: true })
  const edit = button('改价').first()
  await edit.click()
  const price = Number(await matching.getByRole('spinbutton', { name: '余量限价' }).inputValue())
  expect(price).toBeGreaterThan(0)
  await button('确认改价').click()
  await expect(matching.getByRole('status', { name: '模拟网关状态' })).toContainText('余量改价已确认')
  const changed = await data(matching.locator('[data-order][data-limit]:not([data-limit=""])'))
  expect(changed).toHaveLength(1)
  expect(Number(changed[0].limit)).toBeCloseTo(price, 7)
}

export async function reconcileGateway(matching: Locator) {
  const button = (name: string) => matching.getByRole('button', { name, exact: true })
  const state = async () => ({
    orders: await data(matching.locator('[data-order][data-wallet]')),
    balances: await data(matching.locator('[data-balance]')),
    gaps: await data(matching.locator('[data-gap][data-base]')),
    receipts: await matching.getByRole('table', { name: '隔离成交回报' }).innerText(),
  })
  const before = await state()
  expect(before.orders.some((x) => Number(x.filled) > 0)).toBe(true)
  expect(before.orders.some((x) => Number(x.remaining) > 0)).toBe(true)
  expect(before.balances.length).toBeGreaterThan(0)
  expect(before.gaps).toHaveLength(5)
  for (const o of before.orders) {
    expect(Number(o.locked)).toBe(o.side === 'buy' ? Number(o.filled) : 0)
    expect(Number(o.reserved)).toBe(o.side === 'sell' ? Number(o.remaining) : 0)
  }
  for (const w of before.balances) {
    const orders = before.orders.filter((o) => o.wallet === w.balance)
    const flow = orders.reduce((s, o) => s + Number(o.notional) * (o.side === 'buy' ? -1 : 1), 0)
    const fees = orders.reduce((s, o) => s + Number(o.fee), 0)
    expect(Number(w.fees)).toBeCloseTo(fees, 6)
    expect(Number(w.cash)).toBeCloseTo(Number(w.opening) + flow - fees, 6)
    expect(Number(w.free)).toBeCloseTo(Number(w.cash) - Number(w.reserved), 6)
  }
  for (const g of before.gaps) {
    const same = before.orders.filter((o) => o.instrument === g.instrument)
    const net = same.reduce((s, o) => s + (o.side === 'buy' ? 1 : -1) * Number(o.filled), 0)
    const working = same.reduce((s, o) => s + (o.side === 'buy' ? 1 : -1) * Number(o.remaining), 0)
    const gap = (Number(g.goal) * Number(g.base)) / Number(g.unit) - Number(g.projected) - net
    expect(Number(g.gap)).toBeCloseTo(gap, 6)
    expect(Number(g.working)).toBeCloseTo(working, 6)
    expect(Number(g.uncovered)).toBeCloseTo(gap - working, 6)
  }
  const reconnect = async () => {
    await button('断开模拟网关').click()
    await expect(button('撤销剩余')).toBeDisabled()
    await expect(button('撮合下一档')).toBeDisabled()
    await button('重新连接并核对').click()
    await expect(matching.getByRole('status', { name: '模拟网关状态' })).toContainText('重连核对一致')
  }
  await reconnect()
  expect(await state()).toEqual(before)
  await button('撤销剩余').click()
  await expect(matching.getByRole('table', { name: '隔离模拟委托' })).toContainText('已撤余量')
  const cancelled = await state()
  expect(cancelled.orders.every((o) => Number(o.remaining) === 0 && Number(o.reserved) === 0)).toBe(true)
  expect(cancelled.balances.every((w) => Number(w.reserved) === 0 && w.cash === w.free)).toBe(true)
  expect(cancelled.gaps.every((g) => Number(g.working) === 0 && g.gap === g.uncovered)).toBe(true)
  expect(cancelled.receipts).toEqual(before.receipts)
  await reconnect()
  expect(await state()).toEqual(cancelled)
}

export async function frozenNav(analysis: Locator) {
  const participation = analysis.getByRole('spinbutton', { name: '日成交参与上限' })
  await participation.fill('0.01')
  await participation.press('Enter')
  await analysis.getByRole('button', { name: '冻结策略与训练区间' }).click()
  const review = analysis.getByRole('region', { name: '固定策略样本外回放' })
  const marker = review.getByRole('status', { name: '冻结策略版本' })
  await expect(marker).toContainText('sim-cn-weights')
  const [snapshot] = await data(marker)
  expect(Number(snapshot.trainingEnd)).toBe(Number(snapshot.replayStart))
  expect(Number(snapshot.replayEnd)).toBeGreaterThan(Number(snapshot.trainingEnd))
  expect(Number(snapshot.feeBp)).toBe(4)
  const nav = review.getByRole('status', { name: '事件净值' })
  const [first] = await data(nav)
  expect(first.kind).toBe('mark')
  expect(Number(first.eventIndex)).toBe(0)
  await review.getByRole('button', { name: '下一事件' }).click()
  await expect(nav).toHaveAttribute('data-event-index', '1')
  await review.getByRole('button', { name: '回放至末事件' }).click()
  const [last] = await data(nav)
  expect(last.kind).toBe('close')
  expect(Number(last.eventIndex)).toEqual(Number(last.events) - 1)
  expect(Number(last.cash) + Number(last.market)).toBeCloseTo(Number(last.nav), 5)
  expect(Number(last.initial) * (1 + Number(last.change))).toBeCloseTo(Number(last.nav), 5)
  await participation.fill('100')
  await participation.press('Enter')
  await expect(marker).toContainText('0.01%')
  expect(await data(marker)).toEqual([snapshot])
  expect(await data(nav)).toEqual([last])
}

export async function capacityTurns(analysis: Locator) {
  const review = analysis.getByRole('region', { name: '固定策略样本外回放' })
  const table = review.getByRole('table', { name: '固定策略本金与瓶颈' })
  const rows = await data(table.locator('[data-amount][data-gaps]'))
  expect(rows.map((r) => Number(r.amount) / Number(rows[0].amount))).toEqual(
    [1, 2, 5, 10, 20, 50, 100].map((n) => expect.closeTo(n, 6)),
  )
  let crossings = 0
  for (const [i, row] of rows.entries()) {
    expect(Number(row.net)).toBeCloseTo(Number(row.gross) - Number(row.fee) - Number(row.impact), 4)
    expect(Number(row.nav)).toBeCloseTo(Number(row.amount) + Number(row.net), 4)
    const gaps = row.gaps!.split(',').map(Number)
    expect(Number(row.largest)).toBeCloseTo(Math.max(...gaps), 5)
    if (Number(row.largest) > Number(row.amount) * 1e-12)
      expect(row.limiting).toBe(
        ['605990.XSHG', '004998.XSHE', '920999.BJSE', '689990.XSHG', '309790.XSHE'][gaps.indexOf(Math.max(...gaps))],
      )
    if (Number(row.net) === 0 || (i > 0 && Number(row.net) * Number(rows[i - 1].net) < 0)) crossings++
  }
  expect(rows.some((r) => !!r.limiting)).toBe(true)
  const [turn] = await data(review.getByRole('status', { name: '本金与净收益转折' }))
  expect(Number(turn.crossings)).toBe(crossings)
  expect(Number(turn.peak)).toBe(Number(rows.reduce((a, b) => (Number(a.net) >= Number(b.net) ? a : b)).amount))
  await table.getByRole('button').last().click()
  await review.getByRole('button', { name: '回放至末事件' }).click()
  const [final] = await data(review.getByRole('status', { name: '事件净值' }))
  expect(Number(final.nav)).toBeCloseTo(Number(rows[6].nav), 4)
  await review.getByRole('button', { name: '冻结策略与训练区间' }).click()
}
