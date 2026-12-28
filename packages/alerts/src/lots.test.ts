// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import golden from './lots.golden.json'
import {
  applyAlertAction,
  decodeAlerts,
  dueReminders,
  findTriggers,
  createWatch,
  lotReminderPlan,
  lotsToEnd,
  recordAlerts,
  roundToTick,
  type AlertBook,
  type LotPlanInput,
  type PriceAlert,
} from './index.ts'

// 持仓提醒（#3067）：lots.golden.json 由 scripts/lots_reference.py 用 tick-stock-panel（MIT，e86be45）的 lot_to_rules 跑出。
// TSP 口径的价（raw）逐位相等；我们有意不同的几处在每个样例的 differences 里单列，没列的项两边相等。

type Case = (typeof golden.cases)[number]
const NOW = Date.UTC(2026, 8, 28, 2)

describe('批次 → 提醒草稿，对 TSP 金样例', () => {
  for (const item of golden.cases as Case[]) {
    it(item.name, () => {
      const plan = lotReminderPlan(item.input as LotPlanInput)
      expect(plan.ok).toBe(item.expect.ok)
      if (!plan.ok || !item.expect.ok) return
      const tsp = item.tsp as { target: number | null; stop: number | null }
      const fields = new Set((item.differences ?? []).map((diff) => diff.field))
      // TSP 口径的价逐位相等（TSP 没设的我们也没有）。
      expect(plan.target?.raw ?? null).toBe(tsp.target ?? null)
      expect(plan.stop?.raw ?? null).toBe(tsp.stop ?? null)
      // 我们用的价：没列在 differences 里的跟 TSP 一样，列了的跟我们的口径一样。
      expect(plan.target?.price ?? null).toBe(item.expect.target)
      expect(plan.stop?.price ?? null).toBe(item.expect.stop)
      if (!fields.has('target')) expect(plan.target?.price ?? null).toBe(tsp.target ?? null)
      if (!fields.has('stop')) expect(plan.stop?.price ?? null).toBe(tsp.stop ?? null)
      const due = item.expect.due as { day: string; remindOn: string; lead: number } | null
      expect(plan.due && { day: plan.due.day, remindOn: plan.due.remindOn, lead: plan.due.lead }).toEqual(due)
      if (plan.due) expect(plan.due.at).toBe(Date.parse(`${plan.due.remindOn}T01:15:00Z`))
      const tspDate = (item.tsp as { date: { windowStart: string } | null }).date
      if (due && tspDate && !fields.has('due')) expect(due.remindOn).toBe(tspDate.windowStart)
      // 草稿：一个角色一条，都带批次标识，只提醒一次。
      expect(plan.drafts.map((draft) => draft.lot?.role)).toEqual(item.expect.roles)
      for (const draft of plan.drafts) {
        expect(draft.repeat).toBe(item.expect.repeat)
        expect(draft.lot).toMatchObject({ account: 'a1', trade: 't1', day: item.input.lot.buyDay })
      }
      for (const diff of item.differences ?? []) expect(diff.why).not.toBe('')
    })
  }
})

describe('最小变动价位取整', () => {
  it('整数上算，半格处四舍五入，不受浮点影响', () => {
    expect(roundToTick('12.5', 4.12, 1, 0.01)).toBe(13.02)
    expect(roundToTick('10.05', 0, 1, 0.01)).toBe(10.05)
    expect(roundToTick('1.005', 0, 1, 0.01)).toBe(1.01)
    expect(roundToTick('3.456', 2.5, -1, 0.001)).toBe(3.37)
    expect(roundToTick('0.01', 99.9, -1, 0.01)).toBe(0)
  })
})

describe('批次的提醒进告警簿', () => {
  const input: LotPlanInput = {
    lot: { account: 'a1', trade: 't1', symbol: '600519.XSHG', cost: '10', buyDay: '2026-09-28' },
    tick: 0.01,
    targetPct: 10,
    stopPct: 5,
    due: { holdDays: 2 },
    leadDays: 1,
    tradingDays: ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-08'],
  }
  let ids = 0
  const newId = () => `id-${(ids += 1)}`
  const setLot = (book: AlertBook, plan = lotReminderPlan(input)) =>
    applyAlertAction(
      book,
      { type: 'setLot', account: 'a1', trade: 't1', symbol: '600519.XSHG', drafts: plan.ok ? plan.drafts : [] },
      NOW,
      newId,
    )

  it('setLot 整组换：再设一次不会多出来，存档读回来批次标识还在', () => {
    const first = setLot(decodeAlerts(null))
    expect(first.result.ok).toBe(true)
    expect(first.book.alerts.map((alert) => alert.condition)).toEqual(['atLeast', 'atMost', 'date'])
    const again = setLot(first.book)
    expect(again.book.alerts).toHaveLength(3)
    expect(again.book.alerts.every((alert) => !first.book.alerts.some((old) => old.id === alert.id))).toBe(true)
    const stored = decodeAlerts(JSON.parse(JSON.stringify(again.book)))
    expect(stored.alerts.map((alert) => alert.lot?.role)).toEqual(['target', 'stop', 'due'])
    // 用户设的参数跟着存，再打开对话框照原样填回去。
    expect(stored.alerts[0]?.lot?.setting).toEqual({ targetPct: 10, stopPct: 5, due: { holdDays: 2 }, leadDays: 1 })
    const cleared = applyAlertAction(
      again.book,
      { type: 'setLot', account: 'a1', trade: 't1', symbol: '600519.XSHG', drafts: [] },
      NOW,
      newId,
    )
    expect(cleared.book.alerts).toEqual([])
  })

  it('持仓提醒不能单条编辑（图上拖线、单条编辑窗都走 edit）：参数一处说了算，在批次里整组改（#3078）', () => {
    const { book } = setLot(decodeAlerts(null))
    const stop = book.alerts.find((alert) => alert.lot?.role === 'stop')!
    const outcome = applyAlertAction(book, { type: 'edit', id: stop.id, patch: { price: 9 } }, NOW, newId)
    expect(outcome.result).toMatchObject({ ok: false, message: { id: 'alerts.lot.editInLot' } })
    expect(outcome.book).toBe(book)
  })

  it('一条建不成，整组不动', () => {
    const first = setLot(decodeAlerts(null))
    const plan = lotReminderPlan(input)
    if (!plan.ok) throw new Error('plan')
    const broken = [...plan.drafts, { ...plan.drafts[0]!, price: -1 }]
    const outcome = applyAlertAction(
      first.book,
      { type: 'setLot', account: 'a1', trade: 't1', symbol: '600519.XSHG', drafts: broken },
      NOW,
      newId,
    )
    expect(outcome.result.ok).toBe(false)
    expect(outcome.book).toBe(first.book)
  })

  it('不低于、不高于含等于：碰到止损价就触发', () => {
    const { book } = setLot(decodeAlerts(null))
    const fired = findTriggers(book.alerts, '600519.XSHG', createWatch(), [
      { time: NOW + 1, price: 9.6 },
      { time: NOW + 2, price: 9.5 },
    ])
    const stop = book.alerts.find((alert) => alert.lot?.role === 'stop')!
    expect(fired).toEqual([{ id: stop.id, at: NOW + 2, last: 9.5 }])
  })

  it('到期提醒到了时刻才报，报过一次不再报', () => {
    const { book } = setLot(decodeAlerts(null))
    const due = book.alerts.find((alert) => alert.condition === 'date')!
    expect(due.price).toBe(Date.parse('2026-09-29T01:15:00Z'))
    expect(dueReminders(book.alerts, due.price - 1)).toEqual([])
    expect(dueReminders(book.alerts, due.price).map((alert) => alert.id)).toEqual([due.id])
    const after = recordAlerts(book, [{ id: due.id, at: due.price, last: 10 }], [], newId)
    expect(dueReminders(after.alerts, due.price + 60_000)).toEqual([])
  })

  it('批次卖完：提醒停下并写明原因', () => {
    const { book } = setLot(decodeAlerts(null))
    const buys = [{ account: 'a1', trade: 't1' }]
    expect(lotsToEnd(book.alerts, { buys, lots: [{ account: 'a1', trade: 't1' }] })).toEqual([])
    const sold = lotsToEnd(book.alerts, { buys, lots: [] })
    expect(sold).toEqual([{ account: 'a1', trade: 't1', reason: 'soldOut' }])
    const ended = applyAlertAction(book, { type: 'endLots', lots: sold }, NOW, newId).book
    expect(ended.alerts.map((alert: PriceAlert) => [alert.status, alert.lot?.ended])).toEqual([
      ['stopped', 'soldOut'],
      ['stopped', 'soldOut'],
      ['stopped', 'soldOut'],
    ])
    // 标过的不再报；再发一次不改告警簿。
    expect(lotsToEnd(ended.alerts, { buys, lots: [] })).toEqual([])
    expect(applyAlertAction(ended, { type: 'endLots', lots: sold }, NOW, newId).book).toBe(ended)
    expect(findTriggers(ended.alerts, '600519.XSHG', createWatch(), [{ time: NOW + 1, price: 1 }])).toEqual([])
    // 停掉的批次提醒不能恢复：恢复了没人再停它，会一直对着卖掉的批次响。
    const resumed = applyAlertAction(ended, { type: 'resume', id: ended.alerts[0]!.id }, NOW, newId)
    expect(resumed.result).toMatchObject({ ok: false, message: { id: 'alerts.lot.ended' } })
    expect(resumed.book).toBe(ended)
  })

  it('这本台账里没有那笔买入（别的浏览器、账户不在）：不停', () => {
    const { book } = setLot(decodeAlerts(null))
    expect(lotsToEnd(book.alerts, { buys: [], lots: [] })).toEqual([])
    expect(
      lotsToEnd(book.alerts, { buys: [], lots: [], averaged: [{ account: 'a1', symbol: '600519.XSHG' }] }),
    ).toEqual([])
  })

  it('买入日改了跟成本改了一样，停下写 changed', () => {
    const { book } = setLot(decodeAlerts(null))
    const day = book.alerts[0]!.lot!.day
    const held = (value: string) => ({
      buys: [{ account: 'a1', trade: 't1' }],
      lots: [{ account: 'a1', trade: 't1', day: value }],
    })
    expect(lotsToEnd(book.alerts, held(day))).toEqual([])
    expect(lotsToEnd(book.alerts, held('2020-01-02'))).toEqual([{ account: 'a1', trade: 't1', reason: 'changed' }])
  })

  it('行情给的价是 0（停牌、没开盘）：缺价，不算跌破止损', () => {
    const { book } = setLot(decodeAlerts(null))
    expect(findTriggers(book.alerts, '600519.XSHG', createWatch(), [{ time: NOW + 1, price: 0 }])).toEqual([])
  })
})
