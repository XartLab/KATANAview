// SPDX-License-Identifier: AGPL-3.0-only
// 运行中心和原生浏览器回归共用，所有记录都经假引擎和本机行情仓库。没有页面注入。
import { createAlgorithmExecution, type AlgorithmStage } from '../../packages/service/src/dev/algorithm-execution.ts'
import { bridgeFrame, defaultInstances, type FakeEngine } from '../../packages/service/src/dev/fake-engine.ts'
import { isTradingDay, previousTradingDay, localClock } from '../../packages/market/src/rules.ts'
import { simTrades } from '../../packages/market/src/sim/trades.ts'
import { simBars, simInstrumentByRef, simQuote } from '../../packages/market/src/sim/sim-market.ts'
import type { TradeRow } from '../../packages/service/src/warehouse/trade-frames.ts'

export function strategyMarkets(now: number) {
  const minute = 60000
  const account = 'SIM-PORTFOLIO'
  const today = localClock(now, 'Asia/Shanghai').date
  const session = (date: string) => Date.parse(date + 'T13:00:00+08:00')
  const day =
    isTradingDay(today, 'cn') && session(today) + 110 * minute <= now ? today : previousTradingDay(today, 'cn')
  const start = session(day)
  const prior = session(previousTradingDay(day, 'cn'))
  const stocks = ['605990.XSHG', '004998.XSHE', '920999.BJSE', '689990.XSHG', '309790.XSHE']
  const pairs = ['BTC-USDT-SWAP.OKX', 'BTCUSDT-PERP.BINANCE', 'SIM1USDT-PERP.SIM']
  const orders: Record<string, unknown>[] = []
  const fills: Record<string, unknown>[] = []
  const positions: Record<string, unknown>[] = []
  const assigned = new Map<string, number>()
  const tape = new Map<string, TradeRow[]>()
  const own = new Map<TradeRow, { trade_id: string }>()
  const specs = [...stocks, ...pairs].map((instrument_id) => ({
    instrument_id,
    multiplier: '1',
    price_increment: stocks.includes(instrument_id) ? '0.01' : '0.1',
    size_increment: stocks.includes(instrument_id) ? '1' : '0.001',
  }))
  const last = (ref: string, at: number) => {
    const instrument = simInstrumentByRef(ref)
    if (ref === pairs[0] || ref === pairs[1]) return 60000
    const price = instrument && simQuote(instrument, at)?.last
    if (!price) throw new Error('缺模拟行情 ' + ref)
    return price
  }
  function strategy(id: string, symbols: string[], prefix: string, segments: number[]) {
    const cn = stocks.includes(symbols[0])
    const currency = cn ? 'CNY' : 'USDT'
    const offset = cn ? start : Math.floor((now - 30 * minute) / minute) * minute
    const held = new Map<string, { quantity: number; amount: number; at: number; realized: number }>()
    let overnight: { price: number; available: number } | undefined
    let count = 0
    let result = 0
    for (let i = 0; i < segments.length; i++) {
      const slot = segments[i]
      const ref = symbols[slot]
      const key = prefix + '-' + String(i + 1).padStart(2, '0')
      // R08：成长策略隔夜持有 1000 股，当天挂卖 200 股未成。等核心策略也买入后，再分两次卖出各 200 股。
      const carried = prefix === 'GR' && i === 1
      const sell = prefix === 'GR' && i >= 7
      const interval = sell && i > 7 ? 7 * minute : cn ? 215000 : 48000
      const at = (carried ? prior : offset) + i * interval + slot * 720
      const stockLot = ref === stocks[3] ? 200 : 100
      const qty = carried
        ? 1000
        : sell
          ? 200
          : cn
            ? stockLot * (i === 15 ? 15 : 1 + ((i * 7) % 5))
            : i === 15
              ? 1.8
              : 0.08 + 0.01 * (i % 6)
      const reject = i === 11 || i === 25
      const cancel = i === 4 || i === 18 || i === 20
      const open = (sell && i === 7) || (i === segments.length - 1 && segments.length > 10)
      if (sell) {
        if (!overnight || overnight.available < qty) throw Error('模拟减仓超过隔夜可卖量')
        overnight.available -= qty
      }
      const filled = reject || open || cancel ? 0 : qty
      const lag = 12 + slot * 6 + ((i * 17 + slot * 3) % 31) + (i === 15 ? 65 : 0)
      const price = Number((last(ref, at) + (cn ? ((i % 5) - 2) * 0.01 : (i * 7) % 23)).toFixed(cn ? 2 : 1))
      if (carried) overnight = { price, available: filled }
      const end = at + (reject ? lag : open ? lag : 3000 + (i % 5) * 735)
      const fee = cn ? 5 : key === 'RV-03' ? 0 : 0.3
      const common = {
        strategy_id: id,
        client_order_id: key,
        instrument_id: ref,
        venue_order_id: 'V-' + key,
        order_side: sell ? 'SELL' : 'BUY',
      }
      const order = {
        ...common,
        order_type: 'LIMIT',
        order_status: reject ? 'REJECTED' : cancel ? 'CANCELED' : open ? 'ACCEPTED' : 'FILLED',
        quantity: String(qty),
        filled_qty: String(filled),
        price: String(price),
        trigger_price: null,
        avg_px: filled ? String(price) : null,
        reduce_only: false,
        plan_id: null,
        role: null,
        ts_last: end,
        ts_submitted: at,
        ts_accepted: reject ? null : at + lag,
        ts_rejected: reject ? end : null,
        reject_reason: reject ? '模拟拒单 · 限价越界' : null,
      }
      orders.push(order)
      if (!filled) continue
      const parent = i === 15
      const parts = parent ? [Number((qty / 3).toFixed(4)), Number(((qty * 2) / 3).toFixed(4))] : [qty]
      parts.forEach((amount, k) => {
        const when = end - (parts.length - 1 - k) * 1500
        const leaf = parent ? key + '-' + (k + 1) : key
        const keys = { ...common, client_order_id: leaf, venue_order_id: 'V-' + leaf }
        if (parent)
          orders.push({
            ...order,
            ...keys,
            quantity: String(amount),
            filled_qty: String(amount),
            parent_order_id: key,
            ts_submitted: at + 10 + k * 1000,
            ts_accepted: at + 10 + k * 1000 + lag,
            ts_last: when,
          })
        const fill = {
          ...keys,
          trade_id: '',
          last_qty: String(amount),
          last_px: String(price),
          // RV-02 只回报成交，RV-03 明确回报零费。引擎的净盈亏是另一份独立回报。
          commission: key === 'RV-02' ? null : String(fee),
          commission_currency: currency,
          ts_event: when,
        }
        fills.push(fill)
        const instrument = ref === pairs[0] ? 'BTCUSDT-PERP.OKX' : ref
        const rows = tape.get(instrument) ?? []
        const diff = (i % 4 === 2 ? -1 : 1) * (cn ? 0.01 : 1)
        for (const [t, p] of [
          [when - 500, price - diff],
          [when, price],
          [when + 500, price + diff],
        ]) {
          const row: TradeRow = {
            time: t,
            count: 1,
            price: Math.round(p * 1e9),
            size: Math.round(amount * 10000),
            id: 0,
            side: sell ? 'sell' : 'buy',
          }
          rows.push(row)
          if (t === when) own.set(row, fill)
        }
        tape.set(instrument, rows)
        if (Math.floor(when / 86400000) === Math.floor(now / 86400000)) {
          count++
          result += (last(ref, now) - price) * amount * (sell ? -1 : 1) - fee
        }
      })
      const prev = held.get(ref) ?? { quantity: 0, amount: 0, at: end, realized: 0 }
      if (sell && overnight) {
        prev.quantity -= filled
        prev.amount -= filled * overnight.price
        prev.realized += filled * (price - overnight.price)
      } else {
        prev.quantity += filled
        prev.amount += filled * price
      }
      held.set(ref, prev)
    }
    for (const [instrument_id, h] of held) {
      const px = last(instrument_id, now)
      const pnl = Number((px * h.quantity - h.amount).toFixed(2))
      assigned.set(currency, (assigned.get(currency) ?? 0) + Math.round(pnl * 100))
      positions.push({
        strategy_id: id,
        instrument_id,
        position_side: 'LONG',
        quantity: String(Number(h.quantity.toFixed(6))),
        avg_px_open: String(Number((h.amount / h.quantity).toFixed(8))),
        realized_pnl: String(Number(h.realized.toFixed(2))),
        unrealized_pnl: String(pnl),
        ts_opened: h.at,
        price_ts: cn ? Math.min(start + 120 * minute, now) : now,
      })
    }
    return {
      ...defaultInstances()[0],
      id,
      account,
      symbols,
      fills_today: count,
      pnl_today: result.toFixed(2),
      ...(cn
        ? {
            own_limits: {
              max_notional: '50000',
              max_position_notional: prefix === 'GR' ? '200000' : '850000',
              drawdown_stop: prefix === 'GR' ? '200' : '2000',
            },
            drawdown: {
              stop: prefix === 'GR' ? '200' : '2000',
              currency,
              peak_pnl: (result + (prefix === 'GR' ? 180 : 100)).toFixed(2),
              pnl: result.toFixed(2),
              tripped: false,
              reason: null,
            },
          }
        : {}),
    }
  }
  const plan = [0, 1, 0, 2, 1, 0, 0, 2, 1, 0, 0, 1, 0, 0, 1, 0, 2, 1, 0, 0, 2, 0, 1, 2, 0, 2, 1, 0, 1, 0]
  const instances = [
    strategy(
      'cn-core',
      stocks,
      'CN',
      plan.map((v, i) => (i === 12 ? 3 : i === 22 ? 4 : v)),
    ),
    strategy('trend-sim', pairs, 'TR', plan),
    strategy('cn-growth', [stocks[4], stocks[3]], 'GR', [0, 1, 1, 0, 1, 0, 1, 1, 1, 1]),
    strategy('revert-sim', [pairs[0]], 'RV', [0, 0, 0, 0, 0, 0]),
  ]
  // 同一笔模拟成交在引擎和逐笔仓库使用同一编号，不能只按时间和价格追认。
  let id = 90000000
  for (const rows of tape.values()) {
    rows.sort((a, b) => a.time - b.time)
    for (const row of rows) {
      row.id = id++
      const fill = own.get(row)
      if (fill) fill.trade_id = String(row.id)
    }
  }
  // 独立的模拟手工持仓只在账户层报告，不并入任何机器人的日报或成交。
  const unattributed = [
    { currency: 'CNY', unrealized: '12.5', price_ts: Math.min(start + 120 * minute, now) },
    { currency: 'USDT', unrealized: '0', price_ts: now },
  ]
  const pnl = unattributed.map((row) => ({
    ...row,
    unrealized: String(((assigned.get(row.currency) ?? 0) + Math.round(Number(row.unrealized) * 100)) / 100),
  }))
  // 独立于手工存档的场景。取模拟行情源本身的一笔成交，成交编号、前后盘口与盘口历史都来自同一时钟。
  function includeBook() {
    const ref = 'SIM2USDT-PERP.SIM'
    const instrument = simInstrumentByRef(ref)!
    const submittedAt = now - 30000
    const tape = simTrades(instrument, { start: submittedAt, end: now - 1000, limit: 5000, now })
    const tick =
      tape.find(
        (row) =>
          row.side === 'buy' &&
          row.time > submittedAt + 1000 &&
          row.before &&
          row.after &&
          row.before.bid !== row.after.bid &&
          row.amount > 0,
      ) ??
      tape.find(
        (row) => row.side === 'buy' && row.time > submittedAt + 1000 && row.before && row.after && row.amount > 0,
      )
    if (!tick) throw Error('没有可比对的模拟盘口')
    const { price, amount, time, id } = tick
    const fee = '0.3'
    const unrealized = Number(((last(ref, now) - price) * amount).toFixed(2))
    const today = Math.floor(time / 86400000) === Math.floor(now / 86400000)
    const strategy_id = 'book-sim'
    const shared = {
      strategy_id,
      instrument_id: ref,
      order_side: 'BUY',
      venue_order_id: 'V-BOOK-1',
      client_order_id: 'BOOK-1',
    }
    specs.push({
      instrument_id: ref,
      multiplier: '1',
      price_increment: String(instrument.tickSize),
      size_increment: String(instrument.qtyStep),
    })
    orders.push({
      ...shared,
      order_type: 'LIMIT',
      order_status: 'FILLED',
      quantity: String(amount),
      filled_qty: String(amount),
      avg_px: String(price),
      price: String(price),
      trigger_price: null,
      reduce_only: false,
      plan_id: null,
      role: null,
      ts_last: time,
      ts_submitted: submittedAt,
      ts_accepted: submittedAt + 16,
    })
    // 另一张买单仅确认，价格设为最小报价单位。检验没有新回报时，市场观察窗口能否自行向前。
    orders.push({
      ...shared,
      venue_order_id: 'V-BOOK-2',
      client_order_id: 'BOOK-2',
      order_type: 'LIMIT',
      order_status: 'ACCEPTED',
      quantity: String(amount),
      filled_qty: '0',
      avg_px: null,
      price: String(instrument.tickSize),
      trigger_price: null,
      reduce_only: false,
      plan_id: null,
      role: null,
      ts_last: submittedAt + 25,
      ts_submitted: submittedAt + 10,
      ts_accepted: submittedAt + 25,
    })
    fills.push({
      ...shared,
      trade_id: id,
      last_qty: String(amount),
      last_px: String(price),
      commission: fee,
      commission_currency: 'USDT',
      ts_event: time,
    })
    positions.push({
      strategy_id,
      instrument_id: ref,
      position_side: 'LONG',
      quantity: String(amount),
      avg_px_open: String(price),
      realized_pnl: '0',
      unrealized_pnl: String(unrealized),
      ts_opened: time,
      price_ts: now,
    })
    const owned = assigned.get('USDT')! + Math.round(100 * unrealized)
    assigned.set('USDT', owned)
    pnl.find((row) => row.currency === 'USDT')!.unrealized = String(owned / 100)
    instances.push(
      {
        ...defaultInstances()[0],
        account,
        symbols: [ref],
        id: strategy_id,
        pnl_today: today ? (unrealized - Number(fee)).toFixed(2) : '0',
        fills_today: today ? 1 : 0,
      },
      {
        ...defaultInstances()[0],
        account,
        symbols: [ref],
        id: 'paused-sim',
        pnl_today: '0',
        fills_today: 0,
        state: 'error',
        note: '模拟策略数据中断',
        drawdown: { stop: '200', currency: 'USDT', peak_pnl: '180', pnl: '0', tripped: false, reason: null },
      },
    )
    return tick
  }
  // 信号在这根分钟线收盘后才发布。后续价格由工作台独立向模拟行情源读取。
  function recordedSignals() {
    const book = instances.find((x) => x.id === 'book-sim')
    if (!book) return []
    const symbol = book.symbols[0]
    const bars = simBars(simInstrumentByRef(symbol)!, 'M1', { now, end: now - 8 * minute, limit: 46 })
    const answers = bars
      .filter((_, i) => i % 4 === 0)
      .map((bar) => ({
        bar_ts: bar.time,
        time: bar.time + minute + 5_000,
        action: bar.close >= bar.open ? 'buy' : 'sell',
        ordered: false,
        why: '隔离模拟 · 上一分钟方向，未发单',
      }))
    return [
      {
        strategy_id: book.id,
        instrument_id: symbol,
        side: 'flat',
        plan_id: null,
        state: 'RUNNING',
        done: false,
        entry_price: null,
        stop_price: null,
        extreme: null,
        errors: [],
        ai_answers: answers,
      },
    ]
  }
  let executeAlgorithm: ReturnType<typeof createAlgorithmExecution> | undefined
  let algorithm: ReturnType<ReturnType<typeof createAlgorithmExecution>> | undefined
  function includeAlgorithm(stage: AlgorithmStage = 'completed') {
    executeAlgorithm ??= createAlgorithmExecution(now, account, { pause: '等待策略改量', resume: '改量生效，继续执行' })
    const next = executeAlgorithm(stage)
    const { strategyId: id, instrument, position } = next
    // 只替换本实例上一帧。重复心跳或重复到达同一阶段不会再次记入盈亏或生成成交。
    for (const table of [orders, fills, positions]) {
      for (let i = table.length - 1; i >= 0; i--) if (table[i].strategy_id === id) table.splice(i, 1)
    }
    const previous = instances.findIndex((item) => item.id === id)
    if (previous >= 0) instances.splice(previous, 1)
    const spec = specs.find((s) => s.instrument_id === instrument)
    if (!spec) throw Error('缺少算法模拟盘品种规格')
    spec.size_increment = next.sizeIncrement
    orders.push(...next.orders)
    fills.push(...next.fills)
    if (position) positions.push(position)
    const unrealized = Number(position?.unrealized_pnl ?? 0)
    const before = Number(algorithm?.position?.unrealized_pnl ?? 0)
    const currency = next.forecast.currency
    const owned = (assigned.get(currency) ?? 0) + Math.round(unrealized * 100) - Math.round(before * 100)
    assigned.set(currency, owned)
    pnl.find((row) => row.currency === currency)!.unrealized = String(owned / 100)
    const today = next.fills.filter((f) => Math.floor(f.ts_event / 86400000) === Math.floor(now / 86400000))
    instances.push({
      ...defaultInstances()[0],
      id,
      account,
      symbols: [instrument],
      fills_today: today.length,
      pnl_today: (
        (position && Math.floor(position.ts_opened / 86400000) === Math.floor(now / 86400000) ? unrealized : 0) -
        today.reduce((sum, f) => sum + Number(f.commission), 0)
      ).toFixed(2),
    })
    algorithm = next
    return next
  }
  function algorithmStrategy() {
    if (!algorithm) return []
    const { stage, position, strategyId, instrument, plan } = algorithm
    return [
      {
        strategy_id: strategyId,
        plan_id: plan.id,
        instrument_id: instrument,
        side: position ? 'long' : 'flat',
        state: stage === 'paused' ? 'PAUSED' : stage === 'completed' ? 'COMPLETED' : 'RUNNING',
        done: stage === 'completed',
        entry_price: position?.avg_px_open ?? null,
        stop_price: null,
        extreme: null,
        errors: [],
      },
    ]
  }
  function push(engine: FakeEngine) {
    engine.instances = instances
    engine.push(
      bridgeFrame({
        engine: { node: 'katana-engine', exec: 'sandbox', venue: 'SIM', state: 'running', ts: Date.now(), locks: [] },
        account: {
          account_id: instances.length === 1 ? instances[0].account : account,
          pnl,
          unattributed,
          balances: [
            { currency: 'CNY', total: '1000000', free: '900000', locked: '100000' },
            { currency: 'USDT', total: '1000000', free: '950000', locked: '50000' },
          ],
        },
        instances,
        orders,
        fills,
        positions,
        strategies: [...recordedSignals(), ...algorithmStrategy()],
        instruments: specs,
      }),
    )
  }
  const target = (accountId: string) => ({
    id: 'sim-cn-weights',
    name: '沪深北均衡',
    mode: 'weights',
    source: { kind: 'manual' },
    currency: 'CNY',
    accountIds: [accountId],
    items: stocks.map((instrument, i) => ({ instrument, value: ['38', '20', '12', '17', '8'][i], locked: false })),
    updatedAt: now,
  })
  return {
    push,
    includeBook,
    includeAlgorithm,
    tape,
    orders,
    fills,
    instances,
    target,
    positions,
    pnl,
    unattributed,
    assigned,
  }
}
