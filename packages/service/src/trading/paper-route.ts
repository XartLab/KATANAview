import type { ExecutionGateway } from '@katanaview/execution'
import {
  canon,
  dec,
  D,
  ZERO,
  isMultiple,
  parseDec,
  paperRatesFor,
  paperFeeTotal,
  sellReservation,
  type Account,
  type Dec,
  type InstrumentInput,
  type Ledger,
  type Order,
  type Trade,
  type PaperFeeRates,
} from '@katanaview/ledger'
import type {
  PaperRouteQuote,
  PaperRouteResult,
  TradingOpParams,
  TradingResult,
  Rejected,
} from '@katanaview/market/wire/trading'
import type { createPaper } from './paper.ts'

type Input = TradingOpParams<'order.routeQuote'>
type Depth = NonNullable<ReturnType<ReturnType<typeof createPaper>['routeDepth']>>
type Market = {
  account: string
  spec: InstrumentInput
  book: Depth
  rates: PaperFeeRates
  cash: Dec
  held: Dec
  cap?: string | undefined
  turnover?: Dec
}

const badInput = (): Rejected => ({
  ok: false,
  code: 'invalid',
  message: /*i18n*/ {
    id: 'service.route.invalid',
    message: '请检查数量、限价和场所额度，选择同一资产和计价币的不同模拟账户',
  },
})
const stale = (): Rejected => ({
  ok: false,
  code: 'venue',
  message: /*i18n*/ { id: 'service.route.stale', message: '报价已失效或余额、费率、盘口已变，请重新询价' },
})
const unsupported = (): Rejected => ({
  ok: false,
  code: 'venue',
  message: /*i18n*/ { id: 'service.route.unavailable', message: '所选行情或账户未提供可执行的模拟现货报价' },
})
const ttl = 10_000

// 各适配器只交标准规格、可动资金和逐档数量；不从交易所代码或品种名称推导资产。
export function planRoute(input: Input, markets: Market[], id: string, time: number): PaperRouteResult {
  const first = markets[0]?.spec
  const { side } = input
  const buy = side === 'buy'
  const requested = parseDec(input.qty)
  const limit = parseDec(input.limit)
  if (!first || !requested?.gt(0) || (input.limit !== undefined && !limit?.gt(0))) return badInput()
  const venues: PaperRouteQuote['venues'] = []
  const minimum = parseDec(input.minReceive)
  if (input.minReceive !== undefined && (!input.convertTo || side !== 'sell' || !minimum?.gt(0))) return badInput()
  const levels: { market: Market; price: Dec; amount: Dec; net: Dec; index: number }[] = []
  const room: { available: Dec; cap: Dec | null }[] = []
  for (const [index, market] of markets.entries()) {
    const { account, spec, rates, book } = market
    const ceiling = parseDec(market.cap)
    if (market.cap !== undefined && (!ceiling || ceiling.lt(0))) return badInput()
    const turnover = market.turnover ?? ZERO
    const cap = ceiling ? D.max(ZERO, ceiling.minus(turnover)) : null
    if (
      spec.base !== first.base ||
      spec.quote !== first.quote ||
      spec.kind !== first.kind ||
      venues.some((v) => v.account === account)
    )
      return badInput()
    if (
      !parseDec(spec.qtyStep)?.gt(0) ||
      !parseDec(spec.tickSize)?.gt(0) ||
      !parseDec(spec.contractSize)?.eq(1) ||
      !dec(rates.commissionMin).isZero()
    )
      return unsupported()
    const available = D.max(ZERO, buy ? market.cash : market.held)
    const feeRate = paperFeeTotal(rates, side, dec('1'))
    const factor = buy ? dec('1').plus(feeRate) : dec('1').minus(feeRate)
    if (!factor.gt(0)) return unsupported()
    room.push({ available, cap })
    const top = (list: Depth['bids']) => (list[0] ? canon(new D(list[0].price)) : null)
    venues.push({
      account,
      instrument: spec.ref,
      bid: top(book.bids),
      ask: top(book.asks),
      available: canon(available),
      turnover: canon(turnover),
      credit: cap ? canon(cap) : null,
      routed: '0',
      alone: { qty: '0', average: null },
      feeRate: canon(feeRate),
    })
    for (const level of buy ? book.asks : book.bids) {
      const price = new D(level.price)
      const amount = new D(level.amount)
      if (
        !price.isFinite() ||
        !price.gt(0) ||
        !amount.isFinite() ||
        !amount.gt(0) ||
        !isMultiple(price, dec(spec.tickSize ?? '0'))
      )
        return unsupported()
      if (limit && (buy ? price.gt(limit) : price.lt(limit))) continue
      levels.push({ market, price, amount, net: price.times(factor), index })
    }
  }
  levels.sort(
    (a, b) => (buy ? 1 : -1) * (a.net.comparedTo(b.net) || a.price.comparedTo(b.price) || 0) || a.index - b.index,
  )
  // 同一帧、同一费用和额度重算各场所独立报价，只有相同成交量才可比较成本。
  const allocate = (depth = levels) => {
    const wallets = room.map((r) => ({ ...r }))
    const legs: PaperRouteQuote['legs'] = []
    let left = requested,
      fees = ZERO,
      total = ZERO
    for (const { market, price, amount, net, index } of depth) {
      if (left.isZero()) break
      const { account, spec, rates } = market
      const wallet = wallets[index]!
      const step = dec(spec.qtyStep ?? '0')
      const cost = buy ? net : dec('1')
      let lots = D.min(amount, left).dividedToIntegerBy(step)
      lots = D.min(lots, wallet.available.dividedToIntegerBy(cost.times(step)))
      if (wallet.cap) lots = D.min(lots, wallet.cap.dividedToIntegerBy(price.times(step)))
      const qty = lots.times(step)
      if (!qty.gt(0) || qty.lt(dec(spec.minQty ?? '0'))) continue
      const raw = qty.times(price)
      const fee = paperFeeTotal(rates, side, raw)
      wallet.available = wallet.available.minus(qty.times(cost))
      if (wallet.cap) wallet.cap = wallet.cap.minus(raw)
      legs.push({ account, instrument: spec.ref, qty: canon(qty), price: canon(price), fee: canon(fee) })
      total = total.plus(qty.times(net))
      fees = fees.plus(fee)
      left = left.minus(qty)
    }

    return { filled: requested.minus(left), left, fees, total, legs }
  }
  type Plan = ReturnType<typeof allocate>
  const better = (a: Plan, b: Plan) =>
    a.filled.gt(b.filled) || (a.filled.eq(b.filled) && (buy ? a.total.lt(b.total) : a.total.gt(b.total)))
  const best = venues
    .map((row, index) => {
      const plan = allocate(levels.filter((l) => l.index === index))
      row.alone = { qty: canon(plan.filled), average: plan.filled.gt(0) ? canon(plan.total.div(plan.filled)) : null }
      return { ...plan, account: row.account }
    })
    .reduce((a, b) => (better(b, a) ? b : a))
  const single = input.singleVenue || venues.length === 1
  let pooled = single ? best : allocate()
  // 先扫便宜的小手数可能把尾量卡在另一场所的最小手数以下。逐个保留整手场所，再用费后最优档补足。
  if (
    !single &&
    pooled.left.gt(0) &&
    markets.some(({ spec }) => !dec(spec.qtyStep!).eq(first.qtyStep!) || dec(spec.minQty ?? '0').gt(spec.qtyStep!))
  ) {
    for (const index of venues.keys()) {
      const alternate = allocate([
        ...levels.filter((l) => l.index === index),
        ...levels.filter((l) => l.index !== index),
      ])
      if (better(alternate, pooled)) pooled = alternate
    }
  }
  // 不同最小委托量可能使逐档贪心剩下零头，优先选能多成交的单场所方案。
  const { filled, left, fees, total, legs } = better(best, pooled) ? best : pooled
  for (const leg of legs) {
    const row = venues.find((v) => v.account === leg.account)!
    row.routed = canon(dec(row.routed).plus(leg.qty))
  }
  return {
    ok: true,
    quote: {
      id,
      time,
      expires: Math.min(time + ttl, (Math.floor(time / 86_400_000) + 1) * 86_400_000),
      side,
      base: first.base,
      quote: first.quote,
      qty: canon(filled),
      unfilled: canon(left),
      ...(input.requireFull && left.gt(0) ? { blocked: 'partial' as const } : {}),
      ...(filled.gt(0) && best.filled.eq(filled) && venues.length > 1 && !input.singleVenue
        ? {
            comparison: {
              account: best.account,
              saving: canon(buy ? best.total.minus(total) : total.minus(best.total)),
            },
          }
        : {}),
      fees: canon(fees),
      total: canon(total),
      average: filled.gt(0) ? canon(total.div(filled)) : '0',
      legs,
      venues,
    },
  }
}

export function createPaperRouter(
  ledger: Ledger,
  specs: Map<string, InstrumentInput>,
  gate: () => ExecutionGateway,
  depth: ReturnType<typeof createPaper>['routeDepth'],
  now: () => number,
) {
  // 每条连接只保留最后一次询价；同一模拟场所各连接共享已经吃掉的深度。
  const tickets = new WeakMap<object, { input: Input; quote: PaperRouteQuote }>()
  const consumed = new Map<string, Dec>()
  let frame = -Infinity
  const key = (account: string, instrument: string, side: string, price: string) =>
    JSON.stringify([account, instrument, side, price])

  function remainingBook(instrument: string, account: string, direction: Input['side']) {
    const book = depth(instrument, account, frame)
    if (!book) return null
    const side = direction === 'buy' ? 'asks' : 'bids'
    const levels = book[side].flatMap((level) => {
      const used = consumed.get(key(account, instrument, direction, canon(new D(level.price))))
      if (!used) return [level]
      const rest = new D(level.amount).minus(used)
      return rest.gt(0) ? [{ ...level, amount: rest.toNumber() }] : []
    })
    return { ...book, [side]: levels }
  }
  function calculate(input: Input, id: string): PaperRouteResult {
    const accounts = ledger.queryAll({ kind: 'accounts' }) as Account[]
    const markets: Market[] = []
    for (const { account, instrument, cap } of input.venues) {
      const a = accounts.find((a) => a.id === account)
      const spec = specs.get(instrument)
      if (
        a?.source !== 'paper' ||
        a.archivedAt !== null ||
        a.paper?.market !== 'crypto' ||
        spec?.kind !== 'spot' ||
        spec.quote !== a.currency
      )
        return unsupported()
      const book = remainingBook(instrument, account, input.side)
      const cash = parseDec(gate().margin.account(account)?.spotAvailable)
      if (!book || !cash) return unsupported()
      const position = ledger
        .derive()
        .positions(account)
        .find((p) => p.instrument === instrument && p.leg === 'net')
      const reserved = sellReservation(ledger.queryAll({ kind: 'orders', account }) as Order[], account, instrument).qty
      // 模拟授信是场所当日的名义成交额上限。已用额度取实际成交，两段兑换分别占用。
      const day = Math.floor(frame / 86_400_000)
      const turnover = (ledger.queryAll({ kind: 'trades', account }) as Trade[]).reduce((sum, t) => {
        if (
          t.kind !== 'fill' ||
          Math.floor(t.time / 86_400_000) !== day ||
          !t.orderId ||
          !ledger.orderById(t.orderId)?.comment.startsWith('SOR ')
        )
          return sum
        return sum.plus(dec(t.qty).times(t.price))
      }, ZERO)
      markets.push({
        turnover,
        account,
        spec,
        cap,
        book,
        cash,
        held: dec(position?.qty ?? '0').minus(reserved),
        rates: paperRatesFor(a.paper, 'spot', 'taker'),
      })
    }
    const result = planRoute(input, markets, id, frame)
    if (!input.convertTo || !result.ok || !result.quote.legs.length) return result
    const target = specs.get(input.convertTo)
    const targetStep = parseDec(target?.qtyStep)
    if (!targetStep?.gt(0)) return unsupported()
    if (
      input.side !== 'sell' ||
      target?.kind !== 'spot' ||
      target.quote !== result.quote.quote ||
      target.base === result.quote.base
    )
      return badInput()
    // 两段都在同一模拟账户结算。第二段只能花刚卖出的净款，不能跨账户借款。
    const conversion: NonNullable<PaperRouteQuote['conversion']> = {
      base: target.base,
      qty: '0',
      spent: '0',
      fees: '0',
      remainder: '0',
      legs: [],
    }
    for (const market of markets) {
      const { account } = market
      const proceeds = result.quote.legs
        .filter((leg) => leg.account === account)
        .reduce((total, leg) => total.plus(dec(leg.qty).times(leg.price)).minus(leg.fee), ZERO)
      if (!proceeds.gt(0)) continue
      const book = remainingBook(target.ref, account, 'buy')
      if (!book?.asks.length) return unsupported()
      const capacity = proceeds.dividedToIntegerBy(targetStep.times(book.asks[0]!.price)).plus(1).times(targetStep)
      const next = planRoute(
        { side: 'buy', qty: canon(capacity), venues: [{ account, instrument: target.ref }] },
        [
          {
            ...market,
            spec: target,
            book,
            cash: proceeds,
            turnover: result.quote.legs
              .filter((leg) => leg.account === account)
              .reduce((sum, leg) => sum.plus(dec(leg.qty).times(leg.price)), market.turnover ?? ZERO),
          },
        ],
        id,
        frame,
      )
      if (!next.ok) return next
      const rest = proceeds.minus(next.quote.total)
      const last = next.quote.legs.at(-1)
      if (
        !last ||
        rest.gte(
          dec(last.price)
            .times(D.max(targetStep, dec(target.minQty ?? '0')))
            .times(dec('1').plus(next.quote.venues[0]!.feeRate)),
        )
      )
        return unsupported()
      conversion.legs.push(...next.quote.legs)
      conversion.qty = canon(dec(conversion.qty).plus(next.quote.qty))
      conversion.spent = canon(dec(conversion.spent).plus(next.quote.total))
      conversion.fees = canon(dec(conversion.fees).plus(next.quote.fees))
      conversion.remainder = canon(dec(conversion.remainder).plus(rest))
    }
    result.quote.conversion = conversion
    if (input.minReceive && dec(conversion.qty).lt(input.minReceive) && !result.quote.blocked)
      result.quote.blocked = 'minimum'
    return result
  }
  return {
    quote(input: Input, connection?: object): PaperRouteResult {
      if (!connection) return stale()
      tickets.delete(connection)
      const at = now()
      if (at < frame || at >= frame + ttl || Math.floor(at / 86_400_000) !== Math.floor(frame / 86_400_000)) {
        frame = at
        consumed.clear()
      }
      const result = calculate(input, crypto.randomUUID())
      if (result.ok && !result.quote.blocked && result.quote.legs.length)
        tickets.set(connection, { input, quote: result.quote })
      return result
    },
    fill(id: string, connection: object | undefined, afterCommit: (apply: () => void) => void): TradingResult {
      const saved = connection && tickets.get(connection)
      if (!connection || !saved || saved.quote.id !== id) return stale()
      tickets.delete(connection)
      const { input, quote } = saved
      const at = now()
      if (
        at < quote.time ||
        at >= quote.expires ||
        frame !== quote.time ||
        Math.floor(at / 86_400_000) !== Math.floor(frame / 86_400_000)
      )
        return stale()
      const fresh = calculate(input, id)
      if (!fresh.ok || fresh.quote.blocked || JSON.stringify(fresh.quote) !== JSON.stringify(quote)) return stale()
      const gateway = gate()
      const orders = [...quote.legs, ...(quote.conversion?.legs ?? [])].map(
        ({ account, instrument, qty, price }, i) => ({
          account,
          instrument,
          qty,
          price,
          type: 'limit' as const,
          side: i < quote.legs.length ? quote.side : ('buy' as const),
          comment: 'SOR ' + id,
        }),
      )
      for (const order of orders.slice(0, quote.legs.length)) {
        const result = gateway.stoppedFor(order.account) ?? gateway.check(order)
        if (!result.ok) return result
      }
      const result = gateway.fillPaperRoute(orders)
      if (!result.ok) return result
      afterCommit(() => {
        for (const order of orders) {
          const k = key(order.account, order.instrument, order.side, order.price)
          consumed.set(k, (consumed.get(k) ?? ZERO).plus(dec(order.qty)))
        }
      })
      return result
    },
  }
}
