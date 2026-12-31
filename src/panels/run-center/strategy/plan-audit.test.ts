// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { EngineExecutionPlan } from '@katanaview/market/wire/engine'
import { executionRows } from './execution-monitor'
import { planAudit } from './plan-audit'
import { planReceipts } from './plan-receipts'
import type { BoardFill, BoardOrder } from './types'

const plan: EngineExecutionPlan = {
  id: 'P',
  account: 'acct',
  versions: [1, 2].map((version) => ({
    version,
    effectiveAt: version === 1 ? 8 : 20,
    start: 10,
    end: 40,
    totalQty: version === 1 ? '6' : '8',
    slices: [1, 2, 3].map((no) => ({
      no,
      qty: version === 1 || no === 1 ? '2' : '3',
      start: no * 10,
      end: no * 10 + 10,
      clientOrderId: 'C' + no,
    })),
  })),
  events: [],
}
const shared = { strategyId: 'A', instrumentId: 'SIM1USDT-PERP.SIM', orderSide: 'BUY', venueOrderId: null }
const parent: BoardOrder = {
  ...shared,
  clientOrderId: 'parent',
  orderType: 'MARKET',
  orderStatus: 'FILLED',
  price: null,
  triggerPrice: null,
  avgPx: '100',
  quantity: '8',
  filledQty: '8',
  tsLast: 36,
  submittedAt: 10,
  reduceOnly: false,
  planId: 'P',
  executionPlan: plan,
  planVersion: 2,
  role: null,
}
const children: BoardOrder[] = plan.versions[1].slices.map((s) => ({
  ...parent,
  clientOrderId: s.clientOrderId,
  parentClientId: 'parent',
  quantity: s.qty,
  filledQty: s.qty,
  executionPlan: undefined,
  planVersion: s.no === 1 ? 1 : 2,
  submittedAt: s.start + 1,
  tsLast: s.start + 6,
}))
const fill = (no: number, tradeId: string, tsEvent: number, receivedAt: number, lastQty: string): BoardFill => ({
  ...shared,
  clientOrderId: 'C' + no,
  planVersion: no === 1 ? 1 : 2,
  tradeId,
  tsEvent,
  receivedAt,
  lastQty,
  lastPx: '100',
  commission: null,
  commissionCurrency: null,
})
const owner = {
  id: 'A',
  account: 'acct',
  fills: [
    fill(3, 'D', 33, 35, '3'),
    fill(2, 'C', 24, 26, '3'),
    fill(1, 'late', 13, 29, '1'),
    fill(1, 'A', 12, 14, '1'),
    fill(2, 'C', 24, 25, '3'),
  ],
}
const family = executionRows([parent, ...children], 43, null)
const audit = (version?: number) => planAudit(family[0], family, owner, 43, version)

it('三片改量按完整版本替换，跨版本迟到成交只从收到时入账，去重后进度和剩余守恒', () => {
  const old = audit(1),
    current = audit()
  expect(old).toMatchObject({
    revision: { version: 1, totalQty: '6' },
    until: 20,
    filled: '1',
    left: '5',
    duplicates: 0,
    reordered: 0,
  })
  if (!old || old.invalid || !current || current.invalid) throw Error('missing audit')
  expect(old.items.map((i) => i.child?.order.clientOrderId)).toEqual(['C1', undefined, undefined])
  expect(current).toMatchObject({
    revision: { version: 2, totalQty: '8' },
    status: 'complete',
    filled: '8',
    left: '0',
    rate: '100',
    duplicates: 1,
    reordered: 1,
  })
  expect(current.items.map((i) => [i.old, i.slice.qty, i.filled, i.left, i.delay])).toEqual([
    ['2', '2', '2', '0', 1],
    ['2', '3', '3', '0', 1],
    ['2', '3', '3', '0', 1],
  ])
  expect(current.raw.find((e) => e.reordered)?.fill.tradeId).toBe('late')
  expect(current.raw.find((e) => e.duplicate)?.fill.receivedAt).toBe(26)
  expect(current.raw.map((e) => e.fill.receivedAt)).toEqual([14, 25, 26, 29, 35])
  expect(owner.fills[0].tradeId).toBe('D')
})

it('受理号按原始母子单和成交回报双向核对，缺号单列且不反填，不改变客户单号核量', () => {
  const sent = children.map((c) => ({ ...c, ackAt: c.submittedAt! + 1, venueOrderId: 'V-' + c.clientOrderId }))
  const rows = executionRows([parent, ...sent], 43, null)
  const fills = owner.fills.map((f) => ({ ...f, venueOrderId: f.tradeId === 'late' ? null : 'V-' + f.clientOrderId }))
  fills.push({ ...fills[0], strategyId: 'other', tradeId: 'foreign' })
  const current = planAudit(rows[0], rows, { ...owner, fills }, 43)
  if (!current || current.invalid) throw Error('missing audit')
  expect(current.filled).toBe('8')
  const { linked, gaps } = planReceipts(parent, current)
  const chain = linked.map(({ child, fill }) => [
    child.venueOrderId,
    child.parentClientId,
    child.clientOrderId,
    fill.tradeId,
  ])
  expect(chain).toEqual([
    ['V-C1', 'parent', 'C1', 'A'],
    ['V-C2', 'parent', 'C2', 'C'],
    ['V-C3', 'parent', 'C3', 'D'],
  ])
  expect(gaps).toMatchObject([{ reason: 'missing', fill: { venueOrderId: null, tradeId: 'late' } }])
  const old = planAudit(rows[0], rows, { ...owner, fills }, 43, 1)
  if (!old || old.invalid) throw Error('missing audit')
  expect(planReceipts(parent, old).gaps).toEqual([])
})

it('场所受理号复用、号不符、未确认和先成后受理均不能列为已核实', () => {
  const sent = children.map((c, i) => ({ ...c, ackAt: i === 2 ? 36 : c.submittedAt! + 1, venueOrderId: 'V' }))
  sent[2].venueOrderId = 'D'
  const fills = owner.fills.map((f) => ({ ...f, venueOrderId: f.tradeId === 'D' ? 'D' : 'V' }))
  const check = () => {
    const rows = executionRows([parent, ...sent], 43, null)
    const current = planAudit(rows[0], rows, { ...owner, fills }, 43)
    if (!current || current.invalid) throw Error('missing audit')
    return planReceipts(parent, current)
  }
  expect(check().linked).toEqual([])
  expect(check().gaps.map(({ reason }) => reason)).toEqual(['conflict', 'conflict', 'conflict', 'unconfirmed'])
  sent[1].venueOrderId = 'other'
  expect(check().gaps.map(({ reason }) => reason)).toEqual(['conflict', 'unconfirmed'])
  expect(check().linked.map(({ fill }) => fill.tradeId)).toEqual(['A', 'late'])
})

it('只认显式暂停、市场限制和恢复；未到点不判缺片，到期没有对应回报才提示', () => {
  const pending = (at: number, events: EngineExecutionPlan['events']) => {
    const list = executionRows(
      [
        {
          ...parent,
          quantity: at < 20 ? '6' : '8',
          planVersion: at < 20 ? 1 : 2,
          executionPlan: { ...plan, events },
          orderStatus: 'ACCEPTED',
          filledQty: '0',
        },
      ],
      at,
      1,
    )
    return planAudit(list[0], list, { ...owner, fills: [] }, at)
  }
  expect(pending(15, [])).toMatchObject({ status: 'waiting', filled: '0', left: '6' })
  expect(pending(43, [])).toMatchObject({ status: 'missing', filled: '0', left: '8' })
  const pause = { at: 18, kind: 'pause' as const, reason: 'operator' }
  const resume = { at: 21, kind: 'resume' as const, reason: 'ready' }
  expect(pending(43, [pause])).toMatchObject({ status: 'pause', hold: pause })
  expect(pending(43, [resume, pause])).toMatchObject({ status: 'missing', hold: null })
  expect(pending(43, [resume, pause, { at: 24, kind: 'limit', reason: 'market' }])).toMatchObject({ status: 'limit' })
})

it('超出计划发单时段或实发改量需核查，成交号冲突不发布错误进度', () => {
  for (const patch of [{ submittedAt: 19 }, { quantity: '4', orderStatus: 'PARTIALLY_FILLED' }]) {
    const rows = executionRows([parent, children[0], { ...children[1], ...patch }, children[2]], 43, null)
    const result = planAudit(rows[0], rows, owner, 43)
    expect(result).toMatchObject({ status: 'deviation' })
  }
  const conflicted = { ...owner, fills: [...owner.fills, fill(2, 'C', 24, 30, '2')] }
  expect(planAudit(family[0], family, conflicted, 43)).toMatchObject({
    status: 'conflict',
    filled: null,
    left: null,
    rate: null,
  })
  expect(
    planAudit(family[0], family, { ...owner, fills: owner.fills.filter((f) => f.tradeId !== 'late') }, 43),
  ).toMatchObject({ status: 'missing', filled: '7', left: '1' })
})

it('按执行器截止时间核对暂停的回报，未到的成交不提前计入，区分上游去重和本地重发', () => {
  const paused = { ...plan, asOf: 18, duplicateCount: 1, events: [{ kind: 'pause' as const, at: 17, reason: 'amend' }] }
  const rows = executionRows(
    [
      {
        ...parent,
        executionPlan: paused,
        quantity: '6',
        filledQty: '2',
        orderStatus: 'PARTIALLY_FILLED',
        tsLast: 13,
        planVersion: 1,
      },
      children[0],
    ],
    9999,
    1,
  )
  expect(rows[0].problem).toBeNull()
  expect(planAudit(rows[0], rows, owner, 9999)).toMatchObject({
    status: 'pause',
    cutoff: 18,
    filled: '1',
    left: '5',
    duplicates: 1,
    upstream: 1,
  })
})

it('未提供计划、账户或实例不一致时不猜测，重复版本、片号和不守恒的计划不能进入对账', () => {
  expect(planAudit(family[1], family, owner, 43)).toBeNull()
  expect(planAudit(family[0], family, { ...owner, account: 'other' }, 43)).toBeNull()
  expect(planAudit(family[0], family, { ...owner, id: 'B' }, 43)).toBeNull()
  const [first, second] = plan.versions
  for (const revision of [
    { ...second, version: 1 },
    { ...second, totalQty: '6' },
    { ...second, slices: second.slices.map((x) => ({ ...x, no: 1 })) },
  ]) {
    const rows = executionRows(
      [{ ...parent, executionPlan: { ...plan, versions: [first, revision] } }, ...children],
      43,
      null,
    )
    expect(planAudit(rows[0], rows, owner, 43)).toEqual({ invalid: true })
  }
})
