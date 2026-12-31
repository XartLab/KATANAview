// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import { expect, it } from 'vite-plus/test'
import { engineInstances } from './analysis-engine'
import {
  selectCheckRun,
  checkSummary,
  checkCoverage,
  checkTargets,
  orderCheck,
  unmatchedChecks,
} from './execution-check'
import { costReport, type CostFill } from './execution-cost'
import { costInsight } from './execution-insight'
import {
  interventionReceipts,
  childOutcomes,
  executionIssueCounts,
  executionIssues,
  executionRows,
  venueQuality,
} from './execution-monitor'
import { costParts, leafKeys, orderWindow, printsInWindow, type WindowSpec } from './interval-cost'
import { childTimeline, latencyDistribution } from './execution-latency'
import { sliceAudit, childPacing } from './slice-audit'
import { ordersInWindow, marketBreakdown, turnover, volumeBins } from './market-breakdown'
import type { BoardOrder } from './types'

const instrument = 'BTCUSDT-PERP.OKX'
function order(id: string, patch: Partial<BoardOrder> = {}): BoardOrder {
  return {
    clientOrderId: id,
    strategyId: 'A',
    instrumentId: instrument,
    orderSide: 'BUY',
    venueOrderId: null,
    orderType: 'LIMIT',
    orderStatus: 'ACCEPTED',
    quantity: '4',
    filledQty: '0',
    price: '100',
    avgPx: null,
    triggerPrice: null,
    reduceOnly: false,
    planId: null,
    role: null,
    tsLast: 50,
    submittedAt: 10,
    ackAt: 20,
    ...patch,
  }
}
const w: WindowSpec = { instrument, start: 10, end: 50, side: 'buy', limit: '100' }
const print = (time: number, price: number, amount = 1): Trade => ({
  id: String(time),
  time,
  price,
  amount,
  side: 'buy',
})
const fill: CostFill = {
  instrument,
  order: 'p',
  key: 'f',
  side: 'buy',
  time: 20,
  qty: '2',
  price: '100',
  fees: [{ kind: 'commission', currency: 'USDT', amount: '0.10' }],
  bench: { price: '96', time: 10, basis: 'mid', dataTime: 10 },
  spec: { kind: 'linear', quote: 'USDT', contractSize: '1' },
  tradeId: '20',
}

it('母单只对账，子单用母单限价和时间窗，部分成交后撤单同时计入有成交和撤单', () => {
  const rows = executionRows(
    [
      order('p', { filledQty: '3', orderStatus: 'CANCELED' }),
      order('a', {
        parentClientId: 'p',
        quantity: '2',
        filledQty: '2',
        orderStatus: 'FILLED',
        price: '99',
        tsLast: 30,
      }),
      order('b', { parentClientId: 'p', quantity: '2', filledQty: '1', orderStatus: 'CANCELED', ackAt: 40 }),
    ],
    100,
    20,
  )
  expect(rows[0]).toMatchObject({ filled: '3', remaining: '1', percent: 75, problem: null })
  expect(leafKeys(rows, rows[0])).toEqual(new Set([rows[1].key, rows[2].key]))
  expect(orderWindow(rows, rows[1])).toEqual(w)
  expect(venueQuality(rows)).toMatchObject([
    { orders: 2, fillRate: 100, fullRate: 50, cancelRate: 50, p95: 30, ackCount: 2 },
  ])
})
it('按范围查看子单结果，未选中的母单仍可核实，部分成交后撤单不再计为全成', () => {
  const rows = executionRows(
    [
      order('p'),
      order('a', { parentClientId: 'p', quantity: '1', filledQty: '1', orderStatus: 'FILLED' }),
      order('b', { parentClientId: 'p', quantity: '2', filledQty: '1', orderStatus: 'CANCELED' }),
      order('independent'),
      order('missing', { parentClientId: 'other' }),
    ],
    100,
    null,
  )
  const result = childOutcomes(rows, rows.slice(1))
  expect(result.venues).toMatchObject([
    { orders: [rows[1], rows[2]], filled: 1, canceled: 1, partialCanceled: 1, open: 0 },
  ])
  expect(result.unknown).toEqual([rows[4]])
})
it('多级拆单的最近回报、逐子单提交间隔和各段耗时用原回报核算', () => {
  const rows = executionRows(
    [
      order('p'),
      order('s', { parentClientId: 'p', twapIntervalMs: 4 }),
      order('missing', { parentClientId: 's', submittedAt: undefined, quantity: '1' }),
      order('b', { parentClientId: 's', submittedAt: 30, quantity: '1', orderStatus: 'REJECTED', rejectedAt: 34 }),
      order('a', {
        parentClientId: 's',
        submittedAt: 25,
        ackAt: 28,
        quantity: '2',
        filledQty: '2',
        orderStatus: 'FILLED',
        tsLast: 99,
      }),
    ],
    100,
    10,
  )
  expect(rows[0]).toMatchObject({ last: 99, problem: null, remaining: '2' })
  expect(childTimeline(rows, rows[1], [{ ...fill, order: rows[4].key, time: 99 }])).toMatchObject([
    { row: rows[4], gap: null, gapDelta: null, ack: 3, first: 74, afterAck: 71, final: 74, reject: null },
    { row: rows[3], gap: 5, gapDelta: 1, ack: null, first: null, afterAck: null, final: null, reject: 4 },
    { row: rows[2], gap: null, at: null, ack: null },
  ])
})
const localRun = {
  method: { kind: 'twap', timeInterval: '1', szLimit: '2', pxLimit: '100' } as const,
  startedAt: 1000,
  endsAt: 4000,
  completed: [{ no: 1, qty: '2', filledQty: '2', openedAt: 1100, price: '99', open: false }],
  piece: { no: 2, qty: '2', filledQty: '1', openedAt: 2350, price: '100', open: true },
}
function localOrder(patch: Partial<BoardOrder> = {}) {
  return order('local', {
    quantity: '5',
    filledQty: '3',
    twapIntervalMs: 1000,
    localTwap: { source: 'paper', run: localRun },
    ...patch,
  })
}

it('分时母单用存档计划核对尾片、实际间隔、偏移、累计成交和到期未见回报', () => {
  const [row] = executionRows([localOrder()], 3500, 500)
  expect(sliceAudit(row, 3500)).toMatchObject({
    plan: { count: 3, size: '2', tail: '1', interval: 1000 },
    timed: 2,
    due: 3,
    pending: 1,
    next: 3000,
    delay: 500,
    recorded: '3',
    archivedGaps: 0,
    open: 2,
    stalled: true,
    conflict: false,
    reports: [
      { at: 1100, target: 1000, delay: 100, gap: null, gapDelta: null },
      { at: 2350, target: 2000, delay: 350, gap: 1250, gapDelta: 250 },
    ],
  })
  const [finished] = executionRows([localOrder({ orderStatus: 'CANCELED', endTime: 2499 })], 9000, 500)
  expect(sliceAudit(finished, 9000)).toMatchObject({
    due: 2,
    pending: 0,
    next: null,
    open: null,
    delay: null,
    stalled: false,
  })
})

it('回放只看回放时刻；旧档缺号不判漏发，缺固定计划也不借成交量推算', () => {
  const run = { ...localRun, completed: [] }
  const [old] = executionRows([localOrder({ localTwap: { source: 'replay', run, replayAt: 2500 } })], 100000, 200)
  expect(sliceAudit(old, 100000)).toMatchObject({
    timed: 1,
    archivedGaps: 1,
    due: 2,
    pending: 0,
    stalled: false,
    recorded: '1',
    reports: [{ gap: null, gapDelta: null, missingBefore: 1 }],
  })
  const [unknown] = executionRows(
    [localOrder({ localTwap: { source: 'replay', run: { ...run, endsAt: undefined } } })],
    100000,
    200,
  )
  expect(sliceAudit(unknown, 100000)).toMatchObject({
    plan: null,
    pending: null,
    next: null,
    due: null,
    interval: 1000,
  })
  const [venue] = executionRows([localOrder({ localTwap: undefined })], 100000, 200)
  expect(sliceAudit(venue, 100000)).toBeNull()
})

it('重复片号或母单已成不符时不发布分片汇总，不以超出一个间隔为漏片证据', () => {
  const bad = { ...localRun, piece: { ...localRun.piece, no: 1 } }
  const rows = executionRows([localOrder({ localTwap: { source: 'paper', run: bad } })], 3000, 50)
  expect(sliceAudit(rows[0], 3000)).toMatchObject({ conflict: true, recorded: null, pending: null })
  expect(sliceAudit(executionRows([localOrder({ filledQty: '2' })], 3000, 50)[0], 3000)).toMatchObject({
    conflict: true,
    recorded: null,
    pending: null,
  })
  const family = executionRows(
    [
      order('p', { twapIntervalMs: 1000 }),
      order('x', { parentClientId: 'p', submittedAt: 1000 }),
      order('missing', { parentClientId: 'p', submittedAt: undefined }),
      order('y', { parentClientId: 'p', submittedAt: 5000 }),
    ],
    5500,
    null,
  )
  expect(childPacing(childTimeline(family, family[0], []))).toEqual({ sent: 2, missingTime: 1, delayed: 1, stalled: 0 })
})

it('台账和外部回报同时给出不同母单时，子单不计入任何母单', () => {
  const rows = executionRows(
    [order('p', { ledgerId: 'P' }), order('other'), order('x', { parentClientId: 'other', parentLedgerId: 'P' })],
    100,
    null,
  )
  expect(rows[0].children).toHaveLength(0)
  expect(rows[1].children).toHaveLength(0)
  expect(rows[2].conflict).toBe('parent')
})
it('累计量冲突、循环父号和未分段的改价不算区间偏差', () => {
  for (const orders of [
    [order('p', { filledQty: '3' }), order('a', { filledQty: '2', parentClientId: 'p' })],
    [order('p', { parentClientId: 'a' }), order('a', { parentClientId: 'p' })],
    [order('p'), order('p'), order('x', { parentClientId: 'p' })],
    [order('x', { amended: true })],
    [order('x', { submittedAt: undefined })],
    [order('x', { parentClientId: 'absent' })],
  ]) {
    const rows = executionRows(orders, 100, null)
    expect(orderWindow(rows, rows[0])).toBeNull()
  }
})
it('母单台账两次确认改价，子单逐笔按各段限价筛选，TWAP 不把旧价带进下一段', () => {
  const history = [
    { time: 22, note: 'qty 3 → 4; price 100 → 102' },
    { time: 40, note: 'price 102 → 99' },
  ]
  const build = (amendments: typeof history) => {
    const rows = executionRows(
      [order('p', { amended: true, amendments, price: '99' }), order('c', { parentClientId: 'p', price: '98' })],
      100,
      null,
    )
    return orderWindow(rows, rows[1])
  }
  const spec = build(history)
  expect(spec).toMatchObject({
    limit: '100',
    changes: [
      { time: 22, limit: '102' },
      { time: 40, limit: '99' },
    ],
  })
  const prints = [print(14, 101), print(16, 100), print(34, 101), print(35, 103), print(41, 101), print(44, 99)]
  expect(printsInWindow(spec!, prints.reverse())).toMatchObject({ count: 3, excluded: 3, vwap: '100', twap: '100' })
  expect(printsInWindow(spec!, [...prints, print(22, 101)])).toBeNull()
  expect(build([{ time: 35, note: 'qty 2 → 4' }])?.limit).toBe('99')
  for (const broken of [
    [{ time: 40, note: 'price 98 → 100' }],
    [{ time: 9, note: 'price 98 → 99' }],
    [{ time: 20, note: 'unknown' }],
    [{ time: 20, note: 'price 0 → 99' }],
    [history[0], { time: 35, note: 'price 101 → 99' }],
    [history[0], { ...history[1], time: 22 }],
  ])
    expect(build(broken)).toBeNull()
})

it('停滞阈值只作用于未终结且有余量的订单，负耗时不进入分布', () => {
  const rows = executionRows(
    [
      order('x', { ackAt: 9 }),
      order('y', { orderStatus: 'REJECTED', ackAt: 25 }),
      order('z', { orderStatus: 'PENDING_CANCEL' }),
    ],
    100,
    50,
  )
  expect(rows.map((r) => r.problem)).toEqual(['stalled', 'rejected', 'cancel'])
  expect(rows[1].ack).toBeNull()
  expect(latencyDistribution(rows, [], 'ack')[0].samples).toEqual([10])
  expect(orderWindow(rows, rows[0], 100)).toEqual({ ...w, end: 100, follow: true })
  expect(executionRows([order('x')], 100, null)[0].problem).toBeNull()
})
it('买入限价 100，排除 103 后 VWAP 为 99.50，等量成交在 100 多付 0.50', () => {
  const input = [print(10, 99), print(30, 100), print(50, 103), print(30, 100), print(1, 88), print(60, 90)]
  const result = printsInWindow(w, input)
  expect(result).toMatchObject({ vwap: '99.5', twap: '99.5', count: 2, excluded: 1 })
  const report = costReport([
    { ...fill, qty: '1', bench: { price: result!.vwap, basis: 'vwap', time: 10, dataTime: null } },
  ])
  expect(report.sections[0].stats).toMatchObject({ slippage: '0.5', cost: '0.6' })
  expect(printsInWindow({ ...w, side: 'sell' }, input)?.vwap).toBe('101.5')
})
it('区间按量与按时间分别计算，首笔前不填价，零时长与空区间无基准', () => {
  expect(printsInWindow(w, [print(40, 100, 3), print(20, 97), print(30, NaN)])).toMatchObject({
    vwap: '99.25',
    twap: '98',
    from: 20,
  })
  expect(printsInWindow(w, [print(50, 99)])?.twap).toBeNull()
  expect(printsInWindow(w, [print(20, 110), print(10, 10, 0)])).toBeNull()
})
it('逐笔前后盘口与到达价可核对才分解，等待、冲击和价差还原买卖滑点，不混入手续费', () => {
  const quote = (bid: number) => ({ bid, ask: bid + 2, bidSize: 1, askSize: 1 })
  const p = { ...print(20, 100), before: quote(97), after: quote(98) }
  expect(costParts([fill], [p])).toEqual({ wait: '4', impact: '2', spread: '2' })
  expect(costParts([{ ...fill, side: 'sell' }], [p])).toEqual({ wait: '-4', impact: '-2', spread: '-2' })
  for (const invalid of [
    { ...p, id: 'x' },
    { ...p, price: 99 },
    { ...p, time: 21 },
    { ...p, after: undefined },
  ])
    expect(costParts([fill], [invalid])).toBeNull()
})
it('同币种成交分时保留空档，不用基准名义金额冒充成交额', () => {
  const rows = costReport([fill, { ...fill, key: 'b', instrument: 'BTCUSDT-PERP.BINANCE', time: 2020 }]).sections[0]
    .rows
  const venues = ['OKX', 'BINANCE']
  expect(marketBreakdown(rows, '—', venues).map((n) => n.children[0].value)).toEqual([200, 200])
  expect(volumeBins(rows, venues, '—').map((n) => n.count)).toEqual([200, 0, 200])
})

it('同一组内有规格不明的成交，图表整组改用笔数，不把缺失的成交额显示成零', () => {
  const rows = costReport([
    { ...fill, bench: null },
    { ...fill, key: 'missing', instrument: '000001.XSHE', spec: null, bench: null, time: 2020 },
  ]).feeSections[0].rows
  const venues = ['OKX', 'XSHE']
  expect(turnover(rows)).toBeNull()
  expect(marketBreakdown(rows, '—', venues).map((n) => n.children[0].value)).toEqual([1, 1])
  expect(volumeBins(rows, venues, '—').map((b) => b.count)).toEqual([1, 0, 1])
})

it('刷选以成交或提交的时刻为准，保留母单，排除右端点及区间外的同组子单', () => {
  const rows = executionRows(
    [
      order('parent'),
      order('a', { parentClientId: 'parent' }),
      order('b', { parentClientId: 'parent' }),
      order('reject', { orderStatus: 'REJECTED', submittedAt: 30 }),
      order('outside', { submittedAt: 40 }),
    ],
    100,
    null,
  )
  const marks = [
    { order: rows[1].key, time: 20 },
    { order: rows[2].key, time: 40 },
  ]
  expect(ordersInWindow(rows, marks, [20, 40]).map((r) => r.order.clientOrderId)).toEqual(['parent', 'a', 'reject'])
  expect(ordersInWindow(rows, marks, [25, 30])).toHaveLength(0)
})
it('同一段成交的时刻跟随工作台，刷选上下界不随时区改变', () => {
  const rows = costReport([fill]).sections[0].rows
  const [cn] = volumeBins(rows, ['OKX'], '—', 'Asia/Shanghai')
  const [utc] = volumeBins(rows, ['OKX'], '—', 'utc')
  expect([cn.start, cn.end]).toEqual([utc.start, utc.end])
  expect(cn.label).toBe('08:00:00')
  expect(utc.label).toBe('00:00:00')
})

function issueInstance() {
  const refused = order('dup', { orderStatus: 'REJECTED', rejectedAt: 80, tsLast: 90 })
  return {
    id: 'cn',
    engine: 'sandbox',
    catalogId: 'test',
    catalogVersion: '1',
    name: '模拟',
    account: 'sim',
    state: 'running',
    symbols: [instrument],
    positions: [],
    fills: [],
    orders: [refused, order('stuck'), order('cancel', { orderStatus: 'PENDING_CANCEL' })],
    audit: ['dup', 'missing'].map((id) => ({
      id: 'reject:' + id,
      label: '拒绝',
      detail: '网关',
      clientOrderId: id,
      time: 70,
    })),
  }
}

it('处置回执只看提交后的同实例原始回报，重建实例或缺时间不能串联，不把请求当成成功', () => {
  const receipt = {
    instance: 'a',
    recordedAt: 20,
    action: 'instance.stop',
    source: 'panel',
    outcome: 'requested',
    reason: 'test',
  }
  const history = [
    receipt,
    { ...receipt, instance: 'b' },
    { ...receipt, recordedAt: 4 },
    { ...receipt, recordedAt: null },
    { ...receipt, recordedAt: 24, outcome: 'failed' },
  ]
  expect(interventionReceipts(history, 'a', 10)).toMatchObject({
    issue: null,
    undated: 1,
    rows: [{ outcome: 'failed', recordedAt: 24 }, receipt],
  })
  expect(interventionReceipts(null, 'a', 10).issue).toBe('unsupported')
  expect(interventionReceipts(history, 'a', null).issue).toBe('time')
  expect(
    interventionReceipts([...history, { ...receipt, action: 'instance.create', outcome: 'succeeded' }], 'a', 10),
  ).toMatchObject({ issue: 'rebuilt', rows: [] })
})
it('异常按待处理程度排序，确认拒单去重但保留网关未落单和跨品种同号的记录', () => {
  const item = issueInstance()
  const [refused] = item.orders
  const issues = executionIssues([item], 100, 30)
  expect(executionIssueCounts(issues)).toEqual({ active: 2, history: 2, robots: 1 })
  expect(issues.map((issue) => issue.waitMs)).toEqual([50, 50, null, null])
  expect(executionIssueCounts(executionIssues([item], 100, null)).active).toBe(1)
  expect(issues.map((x) => [x.problem, x.time])).toEqual([
    ['cancel', 50],
    ['stalled', 50],
    ['rejected', 80],
    ['rejected', 70],
  ])
  expect(issues.at(-1)?.event?.clientOrderId).toBe('missing')
  const other = order('dup', { instrumentId: '605990.XSHG', orderStatus: 'FILLED', filledQty: '4' })
  expect(executionIssues([{ ...item, orders: [refused, other] }], 100, null).filter((x) => x.event)).toHaveLength(2)
})

it('同号单按账户、机器人和品种区分，重复快照只算一次。终态冲突和网关拒单不计待处理', () => {
  const item = issueInstance()
  const gate = item.audit[1]
  const orders = [
    order('a', { orderStatus: 'PENDING_CANCEL', tsLast: null }),
    order('a', { instrumentId: '605990.XSHG', orderStatus: 'PENDING_CANCEL', tsLast: 110 }),
    order('ended', { orderStatus: 'FILLED', filledQty: '3' }),
    order('expired', { orderStatus: 'EXPIRED' }),
    order('closed', { orderStatus: 'PENDING_CANCEL', endTime: 80 }),
    order('unknown', { tsLast: null }),
  ]
  const robot = {
    ...item,
    orders,
    audit: [
      gate,
      { ...gate },
      { ...gate, id: 'reject:other', accountId: 'foreign' },
      { ...gate, id: 'reject:elsewhere', instanceId: 'another' },
    ],
  }
  const issues = executionIssues([robot, robot, { ...robot, account: 'other' }], 100, 30)
  expect(executionIssueCounts(issues)).toEqual({ active: 4, history: 6, robots: 2 })
  expect(new Set(issues.map((issue) => issue.key)).size).toBe(10)
  expect(issues.every((issue) => issue.waitMs === null)).toBe(true)
  expect(issues.slice(0, 4).every((issue) => issue.active && issue.problem === 'cancel')).toBe(true)
  expect(issues.slice(4).every((issue) => !issue.active)).toBe(true)
  expect(issues.find((issue) => issue.problem === 'conflict')?.row?.conflict).toBe('terminal')
  expect(executionIssueCounts(issues.slice(4)).robots).toBe(0)
})

it('没有订单也能定位出错、风控锁、回撤和未完成计划的实例，同一台有多个原因只算一次', () => {
  const base = {
    catalogId: 'trend',
    catalogVersion: '1',
    account: 'sim',
    state: 'running' as const,
    params: {},
    symbols: [instrument],
    fillsToday: null,
    pnlToday: null,
  }
  const line = { stop: '100', peakPnl: '0', pnl: '-99', currency: 'USDT', tripped: false, reason: null }
  const lock = { lock: 'loss_streak', why: '连亏锁定', effect: '禁止新开仓', since: 50, token: '', releasable: false }
  const plan = {
    planId: 'p',
    instrumentId: instrument,
    side: 'flat' as const,
    state: 'failed',
    entryPrice: null,
    stopPrice: null,
    extreme: null,
    errors: ['计划拒绝'],
    catalogId: 'trend',
    catalogVersion: '1',
  }
  const instances = engineInstances(
    {
      url: '',
      link: 'connected',
      receivedAt: 100,
      records: {},
      snapshot: {
        engine: {
          node: 'test',
          exec: 'sandbox',
          venue: 'SIM',
          state: 'running',
          halted: null,
          ts: 100,
          locks: [
            { ...lock, id: 'locked' },
            { ...lock, id: null },
          ],
        },
        account: { accountId: 'sim', balances: [] },
        instances: [
          { ...base, id: 'failed', state: 'error', note: '进程退出' },
          { ...base, id: 'locked' },
          { ...base, id: 'tripped', drawdown: { ...line, tripped: true, pnl: '-100' } },
          { ...base, id: 'blind', drawdown: { ...line, reason: '缺收盘价', pnl: null } },
          { ...base, id: 'risk', state: 'risk_paused' },
          { ...base, id: 'plan' },
          { ...base, id: 'normal', drawdown: line },
          { ...base, id: 'paused', state: 'paused', note: '人工暂停' },
          { ...base, id: 'stopped', state: 'stopped' },
          { ...base, id: 'manual', state: 'entries_stopped' },
        ],
        strategies: [
          {
            ...plan,
            strategyId: 'plan',
            done: false,
            dataFeeds: [{ ok: false, waitingFor: '5 分钟线', everySecs: 300, lastReceivedMs: null }],
          },
          { ...plan, strategyId: 'normal', done: true },
        ],
        positions: [],
        orders: [],
        fills: [],
        fillsTotal: 0,
        fillsTruncated: false,
        catalog: [],
        instruments: [],
        interventions: null,
      },
    },
    null,
  )
  expect(executionIssues(instances, 100, null)).toHaveLength(0)
  expect(executionIssueCounts([], instances)).toEqual({ active: 0, history: 0, robots: 6 })
  expect(instances.filter((row) => row.monitorReasons?.length).map((row) => row.id)).toEqual([
    'failed',
    'locked',
    'tripped',
    'blind',
    'risk',
    'plan',
  ])
  expect(instances[6].drawdownLine).toMatchObject({ used: '99', remaining: '1', currency: 'USDT' })
  expect(instances[6].drawdownGap).toMatchObject({ hot: true, usedPct: 99 })
  expect(instances[3].drawdownGap?.usedPct).toBeNull()
  expect(instances[0].monitorReasons).toContain('进程退出')
  expect(instances[1].monitorReasons?.join(' ')).toContain('连亏锁定')
  expect(instances[2].monitorReasons?.join(' ')).toContain('实例回撤锁')
  expect(instances[3].monitorReasons?.join(' ')).toContain('缺收盘价')
  expect(instances[5].monitorReasons?.join(' ')).toContain('计划拒绝')
  expect(instances[5].monitorReasons?.join(' ')).toContain('行情未更新 · 5 分钟线')
  const pending = order('open', { strategyId: 'failed', orderStatus: 'PENDING_CANCEL' })
  const issues = executionIssues([{ ...instances[0], orders: [pending] }], 100, null)
  expect(executionIssueCounts(issues, instances)).toEqual({ active: 1, history: 0, robots: 6 })
})

it('切换核对批次只读当前账户成交层，新记录到达时仍定位到原批次，切换账户不会串批次', () => {
  const first = { id: '1', accountId: 'a', layer: 'trades' as const }
  const second = { ...first, id: '2' }
  const other = { ...first, accountId: 'b' }
  const history = [first, second, { ...second, id: '3', layer: 'balance' as const }, other]
  const choice = { account: 'a', id: '1' }
  expect(selectCheckRun(history, 'a', null)).toEqual({ runs: [second, first], run: second, historical: false })
  expect(selectCheckRun(history, 'a', choice)).toMatchObject({ run: first, historical: true })
  expect(selectCheckRun(history, 'b', choice)).toMatchObject({ run: other, historical: false })
})
it('账户核对只沿唯一台账委托回到原实例，查母单带出子单但不带同号的其他品种', () => {
  const orders = [
    order('parent'),
    order('same', { ledgerId: 'child', parentClientId: 'parent' }),
    order('same', { ledgerId: 'cn', instrumentId: '605990.XSHG' }),
  ]
  const instance = { ...issueInstance(), id: 'A', ledgerAccountId: 'acc', orders }
  const rows = executionRows(orders, 100, null)
  const diff = { time: 70, symbol: instrument, what: 'fee', ours: '1', theirs: '2', gap: '1', reason: null }
  const diffs = [
    { ...diff, id: 'one', orderId: 'child' },
    { ...diff, id: 'two', orderId: null },
    { ...diff, id: 'three', orderId: 'cn', symbol: '605990.XSHG' },
  ]
  const other = { ...instance, ledgerAccountId: 'another' }
  const targets = checkTargets([instance, other], 'acc', diffs)
  const parent = orderCheck(targets, instance, rows, rows[0])
  expect([...parent.linked.keys()]).toEqual(['child'])
  expect(parent.linked.get('child')?.rows).toEqual([diffs[0]])
  expect(orderCheck(targets, instance, rows, rows[2]).linked.get('cn')?.rows).toEqual([diffs[2]])
  expect(checkTargets([other], 'acc', diffs).size).toBe(0)
  const duplicate = { ...instance, id: 'B', orders: [order('b', { strategyId: 'B', ledgerId: 'child' })] }
  expect(checkTargets([instance, duplicate], 'acc', diffs).get('child')).toBeNull()
  expect(
    unmatchedChecks(checkTargets([instance, duplicate], 'acc', diffs), [
      ...diffs,
      { ...diffs[0], orderId: 'manual' },
    ]).map((x) => x.issue),
  ).toEqual(['conflict', 'unknown', 'unlinked'])
})

it('同一正常核对只代表上次窗口。多个字段只计一笔，错费分币，漏单不推金额', () => {
  const fee = {
    kind: 'fee' as const,
    field: 'fee',
    ourId: 'a',
    theirId: 'f1',
    ours: '5',
    theirs: '7',
    currency: { ours: 'CNY', theirs: 'CNY' },
  }
  const qty = { ...fee, kind: 'qty' as const, field: 'qty' }
  const missing = { ...qty, kind: 'missing' as const, theirId: 'f2', ourId: null, ours: null, theirs: '100' }
  const diff = { status: 'diff' as const, diffs: [fee, qty, missing] }
  expect(checkSummary(diff)).toEqual({
    count: 2,
    fees: [{ kind: 'commission', currency: 'CNY', amount: '2' }],
    incomplete: false,
  })
  expect(checkSummary({ status: 'ok', diffs: [] })).toEqual({ count: 0, fees: [], incomplete: false })
  expect(checkSummary({ status: 'incomplete', diffs: [{ ...fee, theirId: null }] })).toMatchObject({
    count: null,
    incomplete: true,
  })
  expect(
    checkSummary({ ...diff, diffs: [fee, { ...fee, theirId: 'f3', currency: { ours: 'USD', theirs: 'USD' } }] }).fees,
  ).toHaveLength(2)
  expect(checkSummary({ ...diff, diffs: [fee, { ...fee, kind: 'currency' }] }).fees).toEqual([])
})

it('账户核对正常也不能替晚到、早于窗口、缺时间和未核全的成交背书', () => {
  const run = { from: 10, to: 100, status: 'ok' as const }
  const item = order('x')
  expect(checkCoverage(run, item, [10, 100])).toBe('window')
  expect(checkCoverage(run, item, [50, 101])).toBe('newer')
  expect(checkCoverage(run, order('y', { submittedAt: 101 }), [])).toBe('newer')
  expect(checkCoverage(run, item, [9, 50])).toBe('earlier')
  expect(checkCoverage(run, item, [null])).toBe('unknown')
  expect(checkCoverage(run, item, [])).toBe('unknown')
  expect(checkCoverage({ ...run, status: 'incomplete' }, item, [50])).toBe('incomplete')
})

it('洞察和图表同一口径：保留负滑点和空时间档，未知时间不画不全的累计数', () => {
  const other = { ...fill, key: 'b', instrument: 'BTCUSDT-PERP.BINANCE', time: 2020, side: 'sell' as const }
  const rows = costReport([fill, other]).sections[0].rows
  const data = costInsight(rows, 'cost', 'utc')
  expect(data.points.map((x) => x.value)).toEqual([8.1, 8.1, 0.2])
  expect(data.points.map((x) => x.empty)).toEqual([false, true, false])
  expect(data.points.at(-1)?.reference).toEqual(0.2)
  expect(data.total.cost).toBe('0.2')
  expect(data.drivers('venue').map((d) => [d.key, d.amount.toFixed(), d.point])).toEqual([
    ['OKX', '8.1', 0],
    ['BINANCE', '-7.9', 2],
  ])
  const untimed = costInsight(costReport([fill, { ...other, time: null }]).sections[0].rows, 'fee', 'utc')
  expect(untimed.points).toEqual([])
  expect(untimed.total.fee).toBe('0.2')
})

it('同单跨档成交只数一张，金额和平均每单用成交价、合约乘数与当前分组', () => {
  const base = { ...fill, spec: { ...fill.spec!, contractSize: '2' } }
  const rows = costReport([
    base,
    { ...base, key: 'f2', price: '125', time: 1020 },
    { ...base, key: 'f3', order: 'q', price: '150', time: 2020 },
  ]).sections[0].rows
  const orders = costInsight(rows, 'orders', 'utc')
  const volume = costInsight(rows, 'volume', 'utc')
  const average = costInsight(rows, 'average', 'utc')
  expect(orders.points.map((p) => p.value)).toEqual([1, 1, 2])
  expect(orders.points.map((p) => p.reference)).toEqual([undefined, undefined, undefined])
  expect(volume.points.map((p) => p.value)).toEqual([400, 900, 1500])
  expect(average.points.map((p) => p.value)).toEqual([400, 900, 750])
  expect(average.total.average?.toFixed()).toBe('750')
  expect(average.drivers('order').map((d) => [d.key, d.amount.toFixed()])).toEqual([
    ['p', '900'],
    ['q', '600'],
  ])
  const missing = rows.map((row) => ({ ...row, fill: { ...row.fill, spec: null } }))
  expect(costInsight(missing, 'average', 'utc').points).toEqual([])
  expect(costInsight(missing, 'volume', 'utc').drivers('venue')).toEqual([])
  expect(costInsight(missing, 'orders', 'utc').total.orders).toBe(2)
})
