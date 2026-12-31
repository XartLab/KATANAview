// SPDX-License-Identifier: AGPL-3.0-only
// 仅供隔离引擎使用。SIM1 的每片在确认后的第一笔逐笔到达时按当时可成交深度扫档，未成交余量撤销。
// 不连接实盘网关、不将私有模拟成交写进公共行情带。
import { dec, defaultReplayCommissionRate, floorLot, paperFeeTotal, ZERO, type Dec } from '@katanaview/ledger'
import { simDepth, SimOrderQueue, simInstrumentByRef, simTrades } from '@katanaview/market/sim'
import type { EngineExecutionPlanFrame, EnginePreTradeFrame } from '@katanaview/market/wire/engine'

const stages = ['planned', 'paused', 'working', 'completed'] as const
export type AlgorithmStage = (typeof stages)[number]
const parent = 'ALGO-SIM-1'
const id = 'algo-sim'
const ref = 'SIM1USDT-PERP.SIM'
const feeRates = {
  commissionRate: defaultReplayCommissionRate('linear'),
  commissionMin: '0',
  stampRate: '0',
  transferRate: '0',
}
type Version = EngineExecutionPlanFrame['versions'][number]
type Slice = Version['slices'][number]
const shared = { strategy_id: id, instrument_id: ref, order_side: 'BUY' }
const mid = (bid: number, ask: number) => dec(String(bid)).plus(String(ask)).div(2)
const bp = (change: Dec, base: Dec) => change.div(base).times(10000).toNumber()

export function createAlgorithmExecution(
  now: number,
  account: string,
  reasons = { pause: 'Awaiting strategy amendment', resume: 'Amendment applied' },
) {
  const asset = simInstrumentByRef(ref)!
  if (!asset.qtyStep || !asset.tickSize || asset.product !== 'perp') throw Error('SIM1 contract terms missing')
  const step = dec(String(asset.qtyStep)),
    tick = dec(String(asset.tickSize))
  const start = now - 26000
  const initial = simDepth(asset, start - 500, 1, 128)
  const cap = tick.times(dec(String(initial.asks[0].price)).times('1.03').div(tick).integerValue(2))
  function version(n: number, effective_at: number, quantities: string[]): Version & { limit: string } {
    return {
      version: n,
      effective_at,
      limit: (n === 1 ? cap : cap.minus(tick)).toFixed(),
      start,
      end: start + 24000,
      total_qty: quantities.reduce((sum, q) => sum.plus(q), ZERO).toFixed(),
      slices: quantities.map((qty, i) => ({
        no: i + 1,
        qty,
        start: start + i * 8000,
        end: start + (i + 1) * 8000,
        client_order_id: parent + '-' + (i + 1),
      })),
    }
  }
  const original = version(1, start - 500, ['2', '2', '2'])
  function freeze(plan: Version & { limit: string }, remaining: Slice[]): EnginePreTradeFrame {
    const limit = dec(plan.limit)
    const at = plan.effective_at
    const book = simDepth(asset, at, 1, 128),
      earlier = simDepth(asset, at - 3000, 1, 16)
    const arrival = mid(book.bids[0].price, book.asks[0].price)
    const ask = dec(String(book.asks[0].price))
    const prior = mid(earlier.bids[0].price, earlier.asks[0].price)
    const qty = remaining.reduce((sum, s) => sum.plus(s.qty), ZERO)
    // 事前只观察冻结时点的卖盘与此前三秒漂移；若无法整量穿透，就拒绝启动。
    let left = qty,
      notional = ZERO
    for (const level of book.asks) {
      if (left.isZero() || limit.lt(level.price)) break
      const available = floorLot(dec(String(level.amount)), step)
      const take = available.lt(left) ? available : left
      left = left.minus(take)
      notional = notional.plus(take.times(level.price))
    }
    if (!left.isZero()) throw Error('Insufficient executable depth at forecast time')
    return Object.freeze({
      account,
      parent_client_id: parent,
      instrument: ref,
      side: 'BUY' as const,
      qty: qty.toFixed(),
      limit: limit.toFixed(),
      currency: asset.quote,
      version: plan.version,
      at,
      mid: arrival.toFixed(),
      fee_bp: dec(feeRates.commissionRate).times(10000).toNumber(),
      spread_bp: bp(ask.minus(arrival), arrival),
      wait_bp: bp(arrival.minus(prior), arrival),
      impact_bp: bp(notional.div(qty).minus(ask), arrival),
    })
  }
  const forecast = freeze(original, original.slices)
  const order = (
    client_order_id: string,
    quantity: string,
    pre_trade: EnginePreTradeFrame,
    submitted: number,
    submit_mid: string,
    filled: Dec,
    amount: Dec,
    last: number,
    status: string,
  ) => ({
    ...shared,
    client_order_id,
    venue_order_id: client_order_id === parent ? null : 'SIM-' + client_order_id,
    order_type: 'LIMIT',
    order_status: status,
    quantity,
    filled_qty: filled.toFixed(),
    price: pre_trade.limit,
    trigger_price: null,
    avg_px: filled.gt(0) ? amount.div(filled).toFixed() : null,
    reduce_only: false,
    plan_id: parent,
    role: null,
    ts_submitted: submitted,
    ts_accepted: submitted + 16,
    ts_last: last,
    pre_trade,
    submit_mid,
    plan_version: pre_trade.version,
  })
  function execute(slice: Slice, pre: EnginePreTradeFrame) {
    const submitted = slice.start + 100
    const submit = simDepth(asset, submitted, 1, 16)
    const trade = simTrades(asset, { start: submitted + 17, end: slice.end - 1, limit: Infinity, now })[0]
    if (!trade) throw Error('Missing post-acknowledgement market trades')
    const before = simDepth(asset, trade.time - 1, 1, 128)
    const queue = new SimOrderQueue()
    // 该账户的可交易队列只包含符合品种步长的深度；同价位的量由队首依次扣除。
    const asks = before.asks
      .map(({ price, amount }) => ({ price, amount: floorLot(dec(String(amount)), step).toNumber() }))
      .filter((l) => l.amount > 0)
    queue.depth({ snapshot: true, time: trade.time - 1, bids: before.bids, asks })
    const fills: Array<{
      strategy_id: string
      instrument_id: string
      order_side: string
      client_order_id: string
      venue_order_id: string | null
      trade_id: string
      last_qty: string
      last_px: string
      commission: string
      commission_currency: string
      ts_event: number
      plan_version: number
      before_mid: string
      after_mid: string
      received_at: number
    }> = []
    let filled = ZERO,
      amount = ZERO
    const key = slice.client_order_id
    queue.sweep('buy', Number(pre.limit), Number(slice.qty), trade.time, (price, offer) => {
      const level = asks[fills.length]
      const left = dec(slice.qty).minus(filled)
      const units = floorLot(dec(offer.toPrecision(14)), step)
      const qty = units.gt(left) ? left : units
      if (!qty.gt(0)) return 0
      const notional = qty.times(price)
      const fee = paperFeeTotal(feeRates, 'buy', notional)
      const after = qty.gte(level.amount) ? asks[fills.length + 1]?.price : price
      if (!after || level.price !== price) throw Error('Unverified post-fill book')
      fills.push({
        ...shared,
        client_order_id: key,
        // 隔离盘第三片首笔只回客户单号和成交号，验证投影不会用子单的场所号补齐成交。
        venue_order_id: slice.no === 3 && !fills.length ? null : 'SIM-' + key,
        trade_id: key + '-' + (fills.length + 1),
        last_qty: qty.toFixed(),
        last_px: String(price),
        commission: fee.toFixed(),
        commission_currency: asset.quote,
        ts_event: trade.time,
        plan_version: pre.version,
        received_at: trade.time + 24,
        before_mid: mid(before.bids[0].price, price).toFixed(),
        after_mid: mid(before.bids[0].price, after).toFixed(),
      })
      filled = filled.plus(qty)
      amount = amount.plus(notional)
      return qty.toNumber()
    })
    return {
      order: {
        ...order(
          key,
          slice.qty,
          pre,
          submitted,
          mid(submit.bids[0].price, submit.asks[0].price).toFixed(),
          filled,
          amount,
          trade.time,
          filled.eq(slice.qty) ? 'FILLED' : 'CANCELED',
        ),
        parent_order_id: parent,
      },
      fills,
    }
  }
  const versions = [original]
  const events: EngineExecutionPlanFrame['events'] = []
  const children: ReturnType<typeof execute>[] = []
  let revision = forecast
  return (stage: AlgorithmStage = 'completed') => {
    const count = stages.indexOf(stage)
    if (count < children.length) throw Error('Cannot rewind an executed plan')
    while (children.length < count) {
      const i = children.length
      if (i === 1) {
        // 改价和逐笔同毫秒时没有先后证据。模拟器等到没有逐笔的毫秒再发修订。
        const change = start + 7200
        const busy = new Set(
          simTrades(asset, { start: change, end: change + 99, limit: Infinity, now }).map((t) => t.time),
        )
        let effective = change
        while (busy.has(effective)) effective++
        if (effective > change + 99) throw Error('No unambiguous revision time')
        const amended = version(2, effective, [original.slices[0].qty, '3', '3'])
        revision = freeze(amended, amended.slices.slice(i))
        versions.push(amended)
        events.push({ at: start + 7900, kind: 'resume', reason: reasons.resume })
      }
      const child = execute(versions[versions.length - 1].slices[i], revision)
      children.push(child)
      if (!i) {
        events.push({ at: child.order.ts_last + 100, kind: 'pause', reason: reasons.pause })
        // 第一片末笔的交易所时间不变，回报延迟到第二片之后；不把迟到的旧版本量记入新片。
        const delayed = child.fills.at(-1)
        if (delayed) delayed.received_at = start + 15999
      }
    }
    const versionNow = versions[versions.length - 1]
    const at =
      stage === 'planned'
        ? start + 25
        : stage === 'paused'
          ? events[0].at + 1
          : stage === 'working'
            ? start + 15999
            : now
    const all = children.flatMap((c) => c.fills)
    const arrived = all.filter((f) => f.received_at <= at)
    const delivery = [...arrived, ...arrived.slice(0, 1)].sort((a, b) => a.received_at - b.received_at)
    const seen = new Set<string>()
    const fills = delivery.filter((f) => {
      if (seen.has(f.trade_id)) return false
      seen.add(f.trade_id)
      return true
    })
    const plan: EngineExecutionPlanFrame = {
      id: parent,
      account,
      versions: [...versions],
      events: [...events],
      as_of: at,
      duplicate_count: delivery.length - fills.length,
    }
    const filled = all.reduce((sum, f) => sum.plus(f.last_qty), ZERO)
    const amount = all.reduce((sum, f) => sum.plus(dec(f.last_qty).times(f.last_px)), ZERO)
    const fee = all.reduce((sum, f) => sum.plus(f.commission), ZERO)
    const last = children.at(-1)?.order.ts_last ?? start - 200
    const status = filled.eq(versionNow.total_qty)
      ? 'FILLED'
      : count === 3
        ? 'CANCELED'
        : filled.gt(0)
          ? 'PARTIALLY_FILLED'
          : 'ACCEPTED'
    const root = {
      ...order(parent, versionNow.total_qty, forecast, start - 300, forecast.mid, filled, amount, last, status),
      price: revision.limit,
      execution_plan: plan,
      plan_version: versionNow.version,
    }
    const snap = simDepth(asset, at, 1, 16)
    const mark = mid(snap.bids[0].price, snap.asks[0].price)
    const position = filled.gt(0)
      ? {
          strategy_id: id,
          instrument_id: ref,
          position_side: 'LONG',
          quantity: filled.toFixed(),
          avg_px_open: amount.div(filled).toFixed(),
          realized_pnl: '0',
          unrealized_pnl: mark.times(filled).minus(amount).toFixed(2),
          ts_opened: all[0].ts_event,
          price_ts: at,
        }
      : null
    return {
      stage,
      orders: [root, ...children.map((c) => c.order)],
      fills,
      position,
      forecast,
      plan,
      fee: fee.toFixed(),
      filled: filled.toFixed(),
      duplicates: delivery.length - fills.length,
      late: fills.filter((f) => f.received_at - f.ts_event > 1000).length,
      strategyId: id,
      instrument: ref,
      sizeIncrement: step.toFixed(),
    }
  }
}
