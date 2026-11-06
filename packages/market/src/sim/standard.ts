// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, DepthLevel, DepthUpdate, Liquidation, Trade } from '@katanaview/chart/datafeed'
import type { Instrument } from '../instruments'
import {
  DataSourceError,
  FIXED_SCALE,
  FLAGS,
  RTYPE,
  STAT_TYPES,
  STATUS_ACTIONS,
  UNDEF_PRICE,
  UNDEF_STAT_QUANTITY,
  UNDEF_TIMESTAMP,
  declares,
  isOhlcvSchema,
  msToNs,
  toFixed,
  venueCodeOfLegacy,
  type CapabilityDeclaration,
  type DataSource,
  type OhlcvSchemaName,
  type RecordOf,
  type RecordRequest,
  type SchemaName,
  type Subscription,
} from '../wire/standard/index.ts'
import { barSpans, dayReference, hasSessions, simAdjustFactors } from './ashare'
import { createSimFeed, type SimClock } from './sim-feed'
import { SIM_EPOCH, type SimInstrument } from './minute'
import { SIM_INSTRUMENTS } from './sim-market'

// 模拟行情到数据接口标准 v1 的转换层（决策记录 0044）：模拟市场与现有 Datafeed（图表包的接口）不动，这里把它们的输出换成标准的记录，
// 让模拟行情能过一致性套件（packages/market/src/conformance）。只给开发与测试（决策记录 0009）。
// 哪些 schema 能产出、产不出什么，写在 capabilities() 里：
// - ohlcv-1s/1m/1h/1d、trades：历史与实时（实时的 ohlcv 在这根走完前重复推同一个 ts_event）。
// - mbp-1、mbp-10：只有实时（Datafeed 的盘口历史是按间隔采样的整本，不是事件）；由盘口增量（DepthUpdate）在这一层维护整本、逐价位出事件。
// - x-book-delta：全深度的盘口增量，只有实时；DepthUpdate 的价位绝对量几乎原样换成记录。
// - x-liquidation：永续的强平，历史与实时（现货没有，问到给空）。
// - ohlcv 带 x_amount：模拟市场没有成交额，按典型价 × 成交量估（见 amountOf）；带 x_buy_volume：就是 Bar 的 buyVolume。
// - definition：品种目录；statistics、status、cn-adjust-factor、cn-corporate-action：只有模拟 A 股有（涨跌停价、前收盘价、收盘价、开收盘状态、一次除权除息）。
// - 模拟市场没有的：mbo、加密品种的统计与状态。
// 模拟市场只有一个时间，所以 ts_recv 一律等于 ts_event，并带 BAD_TS_RECV 标记（标准里「源不知道采集时间」的写法）。

const A_SHARE_VENUES = ['XSHG', 'XSHE', 'BJSE']
const ALL_VENUES = ['SIM', ...A_SHARE_VENUES]
const DAY = 86_400_000

const INTERVALS: Readonly<Record<OhlcvSchemaName, string>> = {
  'ohlcv-1s': 'S1',
  'ohlcv-1m': 'M1',
  'ohlcv-1h': 'H1',
  'ohlcv-1d': 'D',
}

const CAPABILITIES: readonly CapabilityDeclaration[] = [
  ...(Object.keys(INTERVALS) as OhlcvSchemaName[]).flatMap((schema): CapabilityDeclaration[] => [
    { schema, mode: 'history', venues: ALL_VENUES },
    { schema, mode: 'live', venues: ['SIM'] },
  ]),
  { schema: 'trades', mode: 'history', venues: ALL_VENUES },
  { schema: 'trades', mode: 'live', venues: ['SIM'] },
  { schema: 'mbp-1', mode: 'live', venues: ['SIM'] },
  { schema: 'mbp-10', mode: 'live', venues: ['SIM'] },
  { schema: 'x-book-delta', mode: 'live', venues: ['SIM'] },
  { schema: 'x-liquidation', mode: 'history', venues: ['SIM'], classes: ['crypto'] },
  { schema: 'x-liquidation', mode: 'live', venues: ['SIM'], classes: ['crypto'] },
  { schema: 'definition', mode: 'history', venues: ALL_VENUES },
  { schema: 'statistics', mode: 'history', venues: A_SHARE_VENUES, classes: ['stocks'] },
  { schema: 'status', mode: 'history', venues: A_SHARE_VENUES, classes: ['stocks'] },
  { schema: 'cn-adjust-factor', mode: 'history', venues: A_SHARE_VENUES, classes: ['stocks'] },
  { schema: 'cn-corporate-action', mode: 'history', venues: A_SHARE_VENUES, classes: ['stocks'] },
]

/** 模拟品种的标准 id：A 股是「代码.MIC」，模拟加密品种是「代码.SIM」，永续加 -PERP 后缀。 */
export function simInstrumentId(instrument: Instrument): string {
  if (instrument.venue === 'sim') return `${instrument.symbol}${instrument.product === 'perp' ? '-PERP' : ''}.SIM`
  const venue = venueCodeOfLegacy(instrument.venue)
  if (!venue) throw new Error(`没有登记的场所：${instrument.venue}`)
  return `${instrument.symbol}.${venue}`
}

const byId = new Map(SIM_INSTRUMENTS.map((instrument) => [simInstrumentId(instrument), instrument]))

const ceilMs = (ns: bigint) => Number((ns + 999_999n) / 1_000_000n)
const floorMs = (ns: bigint) => Number(ns / 1_000_000n)

const header = <R extends number>(rtype: R, ts: number, instrument: string) => ({
  rtype,
  ts_event: msToNs(ts),
  instrument,
})
const RECV = FLAGS.BAD_TS_RECV

/**
 * 模拟市场的 K 线没有成交额，这里按「典型价（最高、最低、收盘的平均）× 成交量」给一个估计，只为让模拟行情带上 x_amount、过成交额的不变量
 * （成交额在 [最低 × 量, 最高 × 量] 里）；它不是逐笔成交累出来的，别拿它当真的成交额。
 */
function amountOf(high: bigint, low: bigint, close: bigint, volume: bigint): bigint {
  return (((high + low + close) / 3n) * volume) / FIXED_SCALE
}

function ohlcvOf(schema: OhlcvSchemaName, id: string, bar: Bar): RecordOf<OhlcvSchemaName> {
  const [high, low, close, volume] = [toFixed(bar.high), toFixed(bar.low), toFixed(bar.close), toFixed(bar.volume)]
  return {
    hd: header(RTYPE[schema], bar.time, id),
    open: toFixed(bar.open),
    high,
    low,
    close,
    volume,
    x_amount: amountOf(high, low, close, volume),
    // 模拟市场的买入量是逐段浮点累加的，换成定点后可能比总量多出一两个单位；转换层把它夹在 [0, 成交量] 里，以满足标准的不变量。
    ...(bar.buyVolume === undefined
      ? {}
      : { x_buy_volume: toFixed(bar.buyVolume) > volume ? volume : toFixed(bar.buyVolume) }),
  } as RecordOf<OhlcvSchemaName>
}

function tradeOf(id: string, trade: Trade): RecordOf<'trades'> {
  return {
    hd: header(RTYPE.trades, trade.time, id),
    price: toFixed(trade.price),
    size: toFixed(trade.amount),
    action: 'T',
    // Trade.side 是主动方：买方主动是 B，卖方主动是 A（DBN 的 Side：Bid 是买方主动）。
    side: trade.side === 'buy' ? 'B' : trade.side === 'sell' ? 'A' : 'N',
    flags: RECV,
    depth: 0,
    ts_recv: msToNs(trade.time),
    sequence: 0,
    x_trade_id: trade.id,
  }
}

function liquidationOf(id: string, item: Liquidation): RecordOf<'x-liquidation'> {
  return {
    hd: header(RTYPE['x-liquidation'], item.time, id),
    price: toFixed(item.price),
    size: toFixed(item.amount),
    // Liquidation.side 是强平单的方向：sell 是多头被强平（卖单，A），buy 是空头被强平（买单，B）。
    side: item.side === 'sell' ? 'A' : 'B',
    flags: RECV,
    ts_recv: msToNs(item.time),
    x_trade_id: item.id,
  }
}

function definitionOf(instrument: SimInstrument, id: string): RecordOf<'definition'> {
  const class_ = instrument.venue !== 'sim' ? 'K' : instrument.product === 'perp' ? 'F' : 'X'
  return {
    hd: header(RTYPE.definition, SIM_EPOCH, id),
    ts_recv: msToNs(SIM_EPOCH),
    min_price_increment: toFixed(instrument.tickSize),
    expiration: UNDEF_TIMESTAMP,
    activation: UNDEF_TIMESTAMP,
    high_limit_price: UNDEF_PRICE,
    low_limit_price: UNDEF_PRICE,
    ...(instrument.contractMultiplier === undefined ? {} : { contract_multiplier: instrument.contractMultiplier }),
    ...(instrument.minQty === undefined ? {} : { min_trade_vol: toFixed(instrument.minQty) }),
    currency: instrument.quote,
    raw_symbol: id.slice(0, id.lastIndexOf('.')),
    exchange: id.slice(id.lastIndexOf('.') + 1),
    asset: instrument.base,
    instrument_class: class_,
    security_update_action: 'A',
    x_asset_class: instrument.category as RecordOf<'definition'>['x_asset_class'],
    x_product: instrument.product as RecordOf<'definition'>['x_product'],
    x_price_precision: instrument.precision,
    ...(instrument.qtyStep === undefined ? {} : { x_qty_increment: toFixed(instrument.qtyStep) }),
    ...(instrument.name === undefined ? {} : { x_name: instrument.name }),
    ...(instrument.board === undefined ? {} : { x_board: instrument.board }),
    ...(instrument.flags?.length ? { x_flags: [...instrument.flags] } : {}),
    ...(instrument.kind === undefined ? {} : { x_kind: instrument.kind }),
    ...(instrument.listedOn === undefined ? {} : { x_listed_on: instrument.listedOn }),
    ...(instrument.delaySeconds === undefined ? {} : { x_delay_seconds: instrument.delaySeconds }),
  }
}

/** [from, to) 里的每个交易日（UTC 零点）。 */
function* daysIn(from: number, to: number): Generator<number> {
  for (let day = Math.floor(Math.max(from, SIM_EPOCH) / DAY) * DAY; day < to; day += DAY) yield day
}

function statisticsOf(instrument: SimInstrument, id: string, from: number, to: number): RecordOf<'statistics'>[] {
  const out: RecordOf<'statistics'>[] = []
  const stat = (ts: number, day: number, type: number, price: number): RecordOf<'statistics'> => ({
    hd: header(RTYPE.statistics, ts, id),
    ts_recv: msToNs(ts),
    ts_ref: msToNs(day),
    price: toFixed(price),
    quantity: UNDEF_STAT_QUANTITY,
    sequence: 0,
    stat_type: type,
    update_action: 1,
    stat_flags: 0,
  })
  for (const day of daysIn(from, to)) {
    const reference = dayReference(instrument, day)
    const spans = barSpans(instrument, day)
    if (!reference || !spans.length) continue
    const open = spans[0][0]
    const close = spans[spans.length - 1][1]
    out.push(stat(open, day, STAT_TYPES.X_PREV_CLOSE, reference.prevClose))
    if (reference.limits) {
      out.push(stat(open, day, STAT_TYPES.UPPER_PRICE_LIMIT, reference.limits.up))
      out.push(stat(open, day, STAT_TYPES.LOWER_PRICE_LIMIT, reference.limits.down))
    }
    out.push(stat(close, day, STAT_TYPES.CLOSE_PRICE, reference.close))
  }
  return out
}

function statusOf(instrument: SimInstrument, id: string, from: number, to: number): RecordOf<'status'>[] {
  const out: RecordOf<'status'>[] = []
  const status = (ts: number, action: number, trading: 'Y' | 'N'): RecordOf<'status'> => ({
    hd: header(RTYPE.status, ts, id),
    ts_recv: msToNs(ts),
    action,
    reason: 1,
    trading_event: 0,
    is_trading: trading,
    is_quoting: trading,
    is_short_sell_restricted: '~',
  })
  for (const day of daysIn(from, to)) {
    const spans = barSpans(instrument, day)
    spans.forEach(([start, end], index) => {
      out.push(status(start, STATUS_ACTIONS.TRADING, 'Y'))
      out.push(
        index === spans.length - 1 ? status(end, STATUS_ACTIONS.CLOSE, 'N') : status(end, STATUS_ACTIONS.PAUSE, 'N'),
      )
    })
  }
  return out
}

/** 模拟 A 股的除权除息（只有带 exRights 的品种有一次）：事件与后复权因子同一个日期。 */
function exRightsOf(instrument: SimInstrument, id: string) {
  const factors = simAdjustFactors(instrument)
  const event = instrument.sim.exRights
  if (!factors.length || !event) return []
  return factors.map(({ time, factor }) => {
    let before = time - DAY
    while (!dayReference(instrument, before)) before -= DAY
    const prevClose = dayReference(instrument, before)!.close
    const referencePrice = dayReference(instrument, time)!.prevClose
    const action: RecordOf<'cn-corporate-action'> = {
      hd: header(RTYPE['cn-corporate-action'], time, id),
      ts_recv: msToNs(time),
      cash_per_share: toFixed(event.cash),
      bonus_per_share: toFixed(event.bonus),
      rights_per_share: 0n,
      rights_price: 0n,
      prev_close: toFixed(prevClose),
      reference_price: toFixed(referencePrice),
    }
    const adjust: RecordOf<'cn-adjust-factor'> = {
      hd: header(RTYPE['cn-adjust-factor'], time, id),
      ts_recv: msToNs(time),
      factor: toFixed(factor),
    }
    return { time, action, adjust }
  })
}

// ---------- 盘口：增量换成逐价位的事件 ----------

type Side = { price: bigint; size: bigint }[]
const emptyLevel = () => ({ bid_px: UNDEF_PRICE, ask_px: UNDEF_PRICE, bid_sz: 0n, ask_sz: 0n, bid_ct: 0, ask_ct: 0 })

/**
 * 维护整本，把每次 DepthUpdate 换成 mbp 事件：每个变了量的价位一条记录，量变多是 A（size 是增加的量）、变少是 C（size 是减少的量，价位没了就是全部），
 * 整本（snapshot）先来一条 R（清空）再按从优到劣逐档 A。只有「事件发生的档位」在前 depth 档以内才出记录（深处的变化不出；它们进了前 depth 档时，
 * levels 反映出来）。同一次更新里先处理价位消失、再处理新增与变量，这样每次更新的最后一条（带 LAST 标记）的盘口不交叉。
 * 笔数没有来源，写 0（标准里「不知道」的写法）。
 */
export function createBookEvents(id: string, depth: number) {
  let bids: Side = []
  let asks: Side = []
  let sequence = 0

  const view = () => {
    const levels = Array.from({ length: depth }, emptyLevel)
    for (let i = 0; i < depth; i += 1) {
      if (bids[i]) {
        levels[i].bid_px = bids[i].price
        levels[i].bid_sz = bids[i].size
      }
      if (asks[i]) {
        levels[i].ask_px = asks[i].price
        levels[i].ask_sz = asks[i].size
      }
    }
    return levels
  }
  const indexOf = (side: Side, price: bigint, descending: boolean) => {
    let low = 0
    let high = side.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (descending ? side[mid].price > price : side[mid].price < price) low = mid + 1
      else high = mid
    }
    return low
  }

  const record = (
    time: number,
    flags: number,
    event: { price: bigint; size: bigint; action: 'A' | 'C' | 'R'; side: 'A' | 'B' | 'N'; depth: number },
  ) => {
    sequence = (sequence + 1) % 2 ** 32
    return {
      hd: header(depth === 1 ? RTYPE['mbp-1'] : RTYPE['mbp-10'], time, id),
      ...event,
      flags: flags | FLAGS.MBP | RECV,
      ts_recv: msToNs(time),
      sequence,
      levels: view(),
    } as RecordOf<'mbp-1'> | RecordOf<'mbp-10'>
  }

  /** 把 side 上 price 的量改成 size，返回事件发生的档位（消失的是它原来的档位）。 */
  const set = (isBid: boolean, price: bigint, size: bigint) => {
    const side = isBid ? bids : asks
    const at = indexOf(side, price, isBid)
    const found = at < side.length && side[at].price === price
    const before = found ? side[at].size : 0n
    if (size === before) return null
    if (size === 0n) side.splice(at, 1)
    else if (found) side[at].size = size
    else side.splice(at, 0, { price, size })
    return { at, before }
  }

  return {
    apply(update: DepthUpdate): (RecordOf<'mbp-1'> | RecordOf<'mbp-10'>)[] {
      const out: (RecordOf<'mbp-1'> | RecordOf<'mbp-10'>)[] = []
      const flags = update.snapshot ? FLAGS.SNAPSHOT : 0
      if (update.snapshot) {
        bids = []
        asks = []
        out.push(record(update.time, flags, { price: UNDEF_PRICE, size: 0n, action: 'R', side: 'N', depth: 0 }))
      }
      const changes = [
        ...update.bids.map((level) => ({ isBid: true, level })),
        ...update.asks.map((level) => ({ isBid: false, level })),
      ] as { isBid: boolean; level: DepthLevel }[]
      // 快照从优到劣逐档加；增量先处理消失的。
      const ordered = update.snapshot
        ? changes.sort((a, b) =>
            a.isBid === b.isBid ? (a.isBid ? b.level.price - a.level.price : a.level.price - b.level.price) : 0,
          )
        : [...changes.filter((c) => c.level.amount === 0), ...changes.filter((c) => c.level.amount !== 0)]
      for (const { isBid, level } of ordered) {
        const price = toFixed(level.price)
        const size = toFixed(level.amount)
        const changed = set(isBid, price, size)
        if (!changed || changed.at >= depth) continue
        const now = size
        out.push(
          record(update.time, flags, {
            price,
            size: now > changed.before ? now - changed.before : changed.before - now,
            action: now > changed.before ? 'A' : 'C',
            side: isBid ? 'B' : 'A',
            depth: changed.at,
          }),
        )
      }
      if (out.length) out[out.length - 1].flags |= FLAGS.LAST
      return out
    },
  }
}

// ---------- 盘口：增量换成全深度的逐价位绝对量 ----------

/**
 * DepthUpdate 本来就是「价位的绝对量，0 是没了，snapshot 是整本」，换成 x-book-delta 几乎是一对一：每个价位一条记录，整本的每条带 SNAPSHOT，
 * 一次更新的最后一条带 LAST。这里还维护一份整本，把「删掉本来就不在的价位」「量没变」这类空动作丢掉，让流能重放（标准要求删的价位原来在盘里）。
 */
export function createBookDeltas(id: string) {
  const sides = { A: new Map<bigint, bigint>(), B: new Map<bigint, bigint>() }
  let sequence = 0n
  return {
    apply(update: DepthUpdate): RecordOf<'x-book-delta'>[] {
      const out: RecordOf<'x-book-delta'>[] = []
      if (update.snapshot) {
        sides.A.clear()
        sides.B.clear()
      }
      const flags = (update.snapshot ? FLAGS.SNAPSHOT : 0) | RECV
      const levels = [
        ...update.bids.map((level) => ({ side: 'B' as const, level })),
        ...update.asks.map((level) => ({ side: 'A' as const, level })),
      ]
      for (const { side, level } of levels) {
        const price = toFixed(level.price)
        const size = toFixed(level.amount)
        const book = sides[side]
        if (size === (book.get(price) ?? 0n)) continue
        if (size === 0n) book.delete(price)
        else book.set(price, size)
        sequence += 1n
        out.push({
          hd: header(RTYPE['x-book-delta'], update.time, id),
          side,
          price,
          size,
          flags,
          ts_recv: msToNs(update.time),
          sequence,
        })
      }
      if (out.length) out[out.length - 1].flags |= FLAGS.LAST
      return out
    },
  }
}

// ---------- 数据源 ----------

/** 模拟行情的标准数据源：时钟可注入（测试用手动时钟）。 */
export function createSimDataSource(clock: SimClock): DataSource {
  const feed = createSimFeed(clock)
  const source: DataSource = {
    id: 'sim',
    capabilities: () => CAPABILITIES,

    async request<S extends SchemaName>(request: RecordRequest<S>): Promise<RecordOf<S>[]> {
      request.signal?.throwIfAborted()
      const { schema, instrument: id } = request
      if (!declares(source, schema, 'history', id)) {
        throw new DataSourceError('unsupported', `模拟行情没有声明 ${id} 的 ${schema} 历史`)
      }
      const instrument = byId.get(id)
      if (!instrument) throw new DataSourceError('unknown_instrument', `没有这个品种：${id}`)
      if (request.end <= request.start) throw new DataSourceError('bad_request', '终点要晚于起点')
      const from = ceilMs(request.start)
      const last = floorMs(request.end - 1n)
      const now = clock.now()
      const signal = request.signal ?? new AbortController().signal
      let records: unknown[]
      if (isOhlcvSchema(schema)) {
        const bars = await feed.getBars({
          symbol: instrument.ref,
          interval: INTERVALS[schema],
          start: from,
          end: last,
          limit: Infinity,
          signal,
        })
        records = bars.map((bar) => ohlcvOf(schema, id, bar))
      } else if (schema === 'trades') {
        const trades = await feed.getTrades!({
          symbol: instrument.ref,
          start: from,
          end: last,
          limit: Infinity,
          signal,
        })
        records = trades.map((trade) => tradeOf(id, trade))
      } else if (schema === 'x-liquidation') {
        const items = await feed.getLiquidations!({
          symbol: instrument.ref,
          start: from,
          end: last,
          limit: Infinity,
          signal,
        })
        records = items.map((item) => liquidationOf(id, item))
      } else if (schema === 'definition') {
        records = [definitionOf(instrument, id)]
      } else if (schema === 'statistics') {
        records = hasSessions(instrument) ? statisticsOf(instrument, id, from, last + 1) : []
      } else if (schema === 'status') {
        records = hasSessions(instrument) ? statusOf(instrument, id, from, last + 1) : []
      } else if (schema === 'cn-corporate-action' || schema === 'cn-adjust-factor') {
        const events = hasSessions(instrument) ? exRightsOf(instrument, id) : []
        records = events.map((event) => (schema === 'cn-adjust-factor' ? event.adjust : event.action))
      } else {
        throw new DataSourceError('unsupported', `模拟行情不产出 ${schema}`)
      }
      // 精确地按 [start, end) 与「不晚于现在」筛：上面的毫秒窗口只是取数的粗范围（统计、状态按日产出）。
      const inWindow = (records as { hd: { ts_event: bigint } }[]).filter(
        (record) =>
          record.hd.ts_event >= request.start && record.hd.ts_event < request.end && record.hd.ts_event <= msToNs(now),
      )
      inWindow.sort((a, b) => (a.hd.ts_event < b.hd.ts_event ? -1 : a.hd.ts_event > b.hd.ts_event ? 1 : 0))
      return (request.limit === undefined ? inWindow : inWindow.slice(0, request.limit)) as RecordOf<S>[]
    },

    subscribe<S extends SchemaName>(
      subscription: Subscription<S>,
      onRecords: (records: RecordOf<S>[]) => void,
      onStatus?: (live: boolean, reason?: string) => void,
    ): () => void {
      const { schema, instrument: id } = subscription
      if (!declares(source, schema, 'live', id)) {
        throw new DataSourceError('unsupported', `模拟行情没有声明 ${id} 的 ${schema} 实时`)
      }
      const instrument = byId.get(id)
      if (!instrument) throw new DataSourceError('unknown_instrument', `没有这个品种：${id}`)
      const push = (records: unknown[]) => {
        if (records.length) onRecords(records as RecordOf<S>[])
      }
      if (isOhlcvSchema(schema)) {
        return feed.subscribeBars(
          { symbol: instrument.ref, interval: INTERVALS[schema] },
          (bar) => push([ohlcvOf(schema, id, bar)]),
          onStatus,
        )
      }
      if (schema === 'trades') {
        return feed.subscribeTrades!(
          { symbol: instrument.ref },
          (trades) => push(trades.map((trade) => tradeOf(id, trade))),
          onStatus,
        )
      }
      if (schema === 'x-liquidation') {
        return feed.subscribeLiquidations!(
          { symbol: instrument.ref },
          (items) => push(items.map((item) => liquidationOf(id, item))),
          onStatus,
        )
      }
      if (schema === 'x-book-delta') {
        const deltas = createBookDeltas(id)
        return feed.subscribeDepth!({ symbol: instrument.ref }, (update) => push(deltas.apply(update)), onStatus)
      }
      // mbp-1、mbp-10（能力声明里只有这几个别的实时 schema）
      const book = createBookEvents(id, schema === 'mbp-1' ? 1 : 10)
      return feed.subscribeDepth!({ symbol: instrument.ref }, (update) => push(book.apply(update)), onStatus)
    },
  }
  return source
}
