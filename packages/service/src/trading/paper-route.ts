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
  PaperRouteEvent,
  PaperRouteQuote,
  PaperRouteResult,
  TradingOpParams,
  TradingResult,
  Rejected,
} from '@katanaview/market/wire/trading'
import { replayRoute, splitRoute } from './paper-route-progress.ts'
import { bestConversion } from './paper-cross.ts'
import type { createPaper } from './paper.ts'
import { solveRouteLots } from './paper-route-lots.ts'

type Input = TradingOpParams<'order.routeQuote'>
type Depth = NonNullable<ReturnType<ReturnType<typeof createPaper>['routeDepth']>>
type Market = {
  account: string
  spec: InstrumentInput
  book: Pick<Depth, 'bids' | 'asks'> & Partial<Depth>
  rates: PaperFeeRates
  cash: Dec
  held: Dec
  cap?: string | undefined
  turnover?: Dec
  reserved?: Dec
  reservedCredit?: Dec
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
export class PaperConversionDeclined extends Error {}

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
  const sources = new Set<string>()
  let expires = Math.min(time + ttl, (Math.floor(time / 86_400_000) + 1) * 86_400_000)
  for (const [index, market] of markets.entries()) {
    const { account, spec, rates, book } = market
    const ceiling = parseDec(market.cap)
    if (market.cap !== undefined && (!ceiling || ceiling.lt(0))) return badInput()
    const turnover = market.turnover ?? ZERO
    const cap = ceiling ? D.max(ZERO, ceiling.minus(turnover).minus(market.reservedCredit ?? ZERO)) : null
    if (book.source !== undefined) {
      if (
        !book.source ||
        sources.has(book.source) ||
        book.instrument !== spec.ref ||
        book.base !== spec.base ||
        book.quote !== spec.quote ||
        !dec(spec.contractSize ?? '0').eq(book.contractSize ?? 0) ||
        book.time === undefined ||
        !Number.isSafeInteger(book.time) ||
        book.time > time
      )
        return unsupported()
      sources.add(book.source)
    }
    const expired = book.time !== undefined && time - book.time >= ttl
    if (!expired && book.time !== undefined) expires = Math.min(expires, book.time + ttl)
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
      bid: expired ? null : top(book.bids),
      ask: expired ? null : top(book.asks),
      ...(book.source ? { source: book.source, observedAt: book.time!, unit: spec.base, stale: expired } : {}),
      ...(market.reserved ? { reserved: canon(market.reserved) } : {}),
      ...(market.reservedCredit ? { reservedCredit: canon(market.reservedCredit) } : {}),
      available: canon(available),
      turnover: canon(turnover),
      credit: cap ? canon(cap) : null,
      routed: '0',
      alone: { qty: '0', average: null },
      feeRate: canon(feeRate),
    })
    if (expired) continue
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
  const single = input.singleVenue || venues.length === 1
  const discrete =
    !single &&
    markets.some(({ spec }) => !dec(spec.qtyStep!).eq(first.qtyStep!) || dec(spec.minQty ?? '0').gt(spec.qtyStep!))
  // 贪心即使凑够数量，也可能为末尾一手吃到更差的价格。异构手数总是同时比较可成交量和含费净额。
  const solution = discrete
    ? solveRouteLots(
        levels,
        markets.map(({ spec }, index) => ({
          ...room[index]!,
          step: dec(spec.qtyStep!),
          minimum: dec(spec.minQty ?? '0'),
        })),
        requested,
        buy,
      )
    : null
  // 仍在原盘口顺序上复用逐档限额、余额、费用和最小委托量核算，求解器只决定每档选多少。
  const selected = (takes: Map<number, Dec>) =>
    levels.flatMap((level, rank) => {
      const amount = takes.get(rank)
      return amount ? [{ ...level, amount }] : []
    })
  const best = venues
    .map((row, index) => {
      const plan = allocate(solution ? selected(solution.alone[index]!) : levels.filter((l) => l.index === index))
      row.alone = {
        qty: canon(plan.filled),
        average: plan.filled.gt(0) ? canon(plan.total.div(plan.filled)) : null,
        depth: plan.legs,
      }
      return { ...plan, account: row.account }
    })
    .reduce((a, b) => (better(b, a) ? b : a))
  let pooled = single ? best : allocate()
  if (solution) {
    const optimized = allocate(selected(solution.pooled))
    if (better(optimized, pooled)) pooled = optimized
  } else if (discrete && pooled.left.gt(0)) {
    // 组合太多时保留原策略：逐个预留整手场所，再用费后最优档补足。报价明确标记未证明最优。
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
      expires,
      side,
      base: first.base,
      quote: first.quote,
      qty: canon(filled),
      unfilled: canon(left),
      ...(discrete ? { solver: solution ? ('exact' as const) : ('bounded' as const) } : {}),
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
  // 每条连接可同时保管两份报价。深度、现金、可卖持仓及当日额度在所有连接间互斥。
  type Ticket = { input: Input; quote: PaperRouteQuote; connection: object }
  const tickets = new Map<string, Ticket>()
  function expire(at: number) {
    for (const [id, { quote }] of tickets) if (at < quote.time || at >= quote.expires) tickets.delete(id)
  }
  function held(account: string, asset: 'cash' | 'inventory' | 'credit', instrument?: string) {
    let total = ZERO
    for (const { quote } of tickets.values()) {
      for (const leg of quote.legs) {
        if (leg.account !== account) continue
        if (asset === 'cash' && quote.side === 'buy') total = total.plus(dec(leg.qty).times(leg.price)).plus(leg.fee)
        if (asset === 'inventory' && quote.side === 'sell' && leg.instrument === instrument) total = total.plus(leg.qty)
        if (asset === 'credit') total = total.plus(dec(leg.qty).times(leg.price))
      }
      // 兑换第二段只使用本户第一段净收，不冻结已有现金，仍占用日额度。
      if (asset === 'credit')
        for (const leg of quote.conversion?.legs ?? [])
          if (leg.account === account) total = total.plus(dec(leg.qty).times(leg.price))
    }
    return total
  }
  function reserved(account: string, instrument?: string): Dec {
    expire(now())
    return held(account, instrument === undefined ? 'cash' : 'inventory', instrument)
  }
  const consumed = new Map<string, Dec>()
  let frame = -Infinity
  const key = (account: string, instrument: string, side: string, price: string) =>
    JSON.stringify([account, instrument, side, price])

  function remainingBook(
    instrument: string,
    account: string,
    direction: Input['side'],
    lagMs = 0,
    lock?: PaperRouteQuote,
  ) {
    const book = depth(instrument, account, frame - lagMs)
    if (!book?.source || !Number.isSafeInteger(book.time)) return null
    const reserved = new Map<string, Dec>()
    for (const { quote } of tickets.values()) {
      const legs = direction === quote.side ? quote.legs : direction === 'buy' ? (quote.conversion?.legs ?? []) : []
      for (const leg of legs)
        if (leg.instrument === instrument && leg.account === account)
          reserved.set(leg.price, (reserved.get(leg.price) ?? ZERO).plus(leg.qty))
    }
    const fixed = lock && (lock.side === direction ? lock.legs : (lock.conversion?.legs ?? []))
    const side = direction === 'buy' ? 'asks' : 'bids'
    const levels = book[side].flatMap((level) => {
      const price = canon(new D(level.price))
      const used = consumed.get(key(account, instrument, direction, price)) ?? ZERO
      let rest = new D(level.amount).minus(used).minus(reserved.get(price) ?? ZERO)
      if (fixed) {
        const leg = fixed.find((l) => l.account === account && l.instrument === instrument && l.price === price)
        if (!leg) return []
        rest = D.min(rest, dec(leg.qty))
      }
      return rest.gt(0) ? [{ ...level, amount: rest.toNumber() }] : []
    })
    return { ...book, [side]: levels }
  }
  function calculate(input: Input, id: string, lock?: PaperRouteQuote): PaperRouteResult {
    const accounts = ledger.queryAll({ kind: 'accounts' }) as Account[]
    const markets: Market[] = []
    for (const { account, instrument, cap, lagMs } of input.venues) {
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
      const book = remainingBook(instrument, account, input.side, lagMs, lock)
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
        reservedCredit: held(account, 'credit'),
        reserved: input.side === 'buy' ? held(account, 'cash') : held(account, 'inventory', instrument),
        account,
        spec,
        cap,
        book,
        cash,
        held: dec(position?.qty ?? '0')
          .minus(reserved)
          .minus(held(account, 'inventory', instrument)),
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
    // 同一报价号下所有候选路径共享同一时刻、同一账户的第二段盘口。
    const books = new Map(
      markets.map(
        ({ account }, i) => [account, remainingBook(target.ref, account, 'buy', input.venues[i]?.lagMs, lock)] as const,
      ),
    )
    const origins = [...books.values()].flatMap((book) => (book ? [book.source] : []))
    if (new Set(origins).size !== origins.length) return unsupported()
    const quote = bestConversion(result.quote, (sales) => {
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
        const proceeds = sales
          .filter((leg) => leg.account === account)
          .reduce((total, leg) => total.plus(dec(leg.qty).times(leg.price)).minus(leg.fee), ZERO)
        if (!proceeds.gt(0)) continue
        const book = books.get(account)
        if (!book?.asks.length) return null
        const capacity = proceeds.dividedToIntegerBy(targetStep.times(book.asks[0]!.price)).plus(1).times(targetStep)
        const next = planRoute(
          { side: 'buy', qty: canon(capacity), venues: [{ account, instrument: target.ref }] },
          [
            {
              ...market,
              spec: target,
              book,
              cash: proceeds,
              turnover: sales
                .filter((leg) => leg.account === account)
                .reduce((sum, leg) => sum.plus(dec(leg.qty).times(leg.price)), market.turnover ?? ZERO),
            },
          ],
          id,
          frame,
        )
        if (!next.ok) return null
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
          return null
        conversion.legs.push(...next.quote.legs)
        conversion.qty = canon(dec(conversion.qty).plus(next.quote.qty))
        conversion.spent = canon(dec(conversion.spent).plus(next.quote.total))
        conversion.fees = canon(dec(conversion.fees).plus(next.quote.fees))
        conversion.remainder = canon(dec(conversion.remainder).plus(rest))
        ;(conversion.balances ??= []).push({
          account,
          proceeds: canon(proceeds),
          spent: next.quote.total,
          remainder: canon(rest),
          qty: next.quote.qty,
        })
      }
      return conversion
    })
    if (!quote?.conversion) return unsupported()
    if (input.minReceive && dec(quote.conversion.qty).lt(input.minReceive) && !quote.blocked) quote.blocked = 'minimum'
    return { ok: true, quote }
  }
  return {
    reserved,
    quote(input: Input, connection?: object): PaperRouteResult {
      if (!connection) return stale()
      const at = now()
      expire(at)
      if (at < frame || at >= frame + ttl || Math.floor(at / 86_400_000) !== Math.floor(frame / 86_400_000)) {
        frame = at
        consumed.clear()
      }
      for (const [id, ticket] of tickets) {
        if (ticket.connection !== connection || (ticket.input.slot ?? 'first') !== (input.slot ?? 'first')) continue
        if (ticket.quote.progress?.state === 'working') return badInput()
        tickets.delete(id)
      }
      const result = calculate(input, crypto.randomUUID())
      if (result.ok && !result.quote.blocked && result.quote.legs.length) {
        if (at >= result.quote.expires) return stale()
        tickets.set(result.quote.id, { input, quote: result.quote, connection })
      }
      return result
    },
    fill(
      id: string,
      connection: object | undefined,
      afterCommit: (apply: () => void) => void,
      action?: TradingOpParams<'order.routeFill'>['action'],
    ): TradingResult {
      const at = now()
      expire(at)
      const saved = tickets.get(id)
      if (!connection || saved?.connection !== connection) return stale()
      const { input, quote } = saved
      if (frame !== quote.time || at < quote.time || at >= quote.expires) return stale()
      const flow = quote.progress
      if ((flow?.state === 'working') !== (action === 'cancel')) return badInput()
      if (action === 'reject' && flow?.state !== 'retry') return badInput()
      if (action === 'partial' && (flow || !input.singleVenue || input.requireFull || quote.conversion))
        return badInput()
      if (action === 'failConversion' && !quote.conversion) return badInput()
      tickets.delete(id)
      if (action === 'release') return { ok: true }
      const account = quote.legs[0]!.account
      const prior = flow?.events ?? []
      const submit: PaperRouteEvent = { seq: prior.length + 1, kind: 'submit', account, attempt: id, qty: quote.qty }
      // 模拟场所重发上一笔已入账成交，撤单确认先于这份迟到回报送达。只有重放出的最终余量能参与重新询价。
      const replay = (events: PaperRouteEvent[]) => {
        const delivery = events.length > 2 ? [events[0]!, ...events.slice(2), events[1]!, events[1]!] : events
        return replayRoute(flow?.parent ?? id, flow?.target ?? quote.qty, delivery)
      }
      if (flow && (action === 'cancel' || action === 'reject')) {
        const progress = replay(
          action === 'cancel'
            ? [...prior, { ...submit, attempt: flow.parent, kind: 'cancel', qty: flow.remaining }]
            : [...prior, submit, { ...submit, seq: submit.seq + 1, kind: 'reject' }],
        )
        if (!progress || progress.state !== 'retry') return stale()
        const remaining = input.venues.filter((v) => v.account !== account)
        const retry = { ...input, venues: remaining, qty: progress.remaining, requireFull: true }
        const next = remaining.length ? calculate(retry, crypto.randomUUID()) : null
        if (!next?.ok || next.quote.blocked || !next.quote.legs.length || at >= next.quote.expires)
          return { ok: true, route: { progress } }
        const ticket = { ...next.quote, progress }
        afterCommit(() => tickets.set(ticket.id, { input: retry, quote: ticket, connection }))
        return { ok: true, route: { progress, next: ticket } }
      }
      // 只复核已预占的档位；另一份报价释放后，可用量变多或出现更优价格不会令这张报价失效。
      const fresh = calculate(input, id, quote)
      const terms = (q: PaperRouteQuote) =>
        JSON.stringify([
          q.legs,
          q.conversion?.legs,
          q.conversion?.balances,
          q.venues.filter((v) => v.routed !== '0').map((v) => [v.account, v.instrument, v.source, v.observedAt]),
        ])
      if (!fresh.ok || fresh.quote.blocked || at >= fresh.quote.expires || terms(fresh.quote) !== terms(quote))
        return stale()
      const spec = specs.get(quote.legs[0]!.instrument)!
      const partial = action === 'partial' ? splitRoute(quote, spec.qtyStep!, spec.minQty ?? '0') : null
      if (action === 'partial' && !partial) return badInput()
      const settle = partial?.settled ?? quote
      const gateway = gate()
      const orders = [...settle.legs, ...(settle.conversion?.legs ?? [])].map(
        ({ account, instrument, qty, price }, i) => ({
          account,
          instrument,
          qty,
          price,
          type: 'limit' as const,
          side: i < settle.legs.length ? settle.side : ('buy' as const),
          comment: 'SOR ' + id,
        }),
      )
      for (const order of orders.slice(0, settle.legs.length)) {
        const result = gateway.stoppedFor(order.account) ?? gateway.check(order)
        if (!result.ok) return result
      }
      const result = gateway.fillPaperRoute(
        orders,
        action === 'failConversion' ? { at: settle.legs.length, reason: new PaperConversionDeclined() } : undefined,
      )
      if (!result.ok) return result
      const progress =
        partial || flow
          ? replay([
              ...prior,
              submit,
              {
                ...submit,
                seq: submit.seq + 1,
                kind: 'fill',
                qty: settle.qty,
                orders: result.ids ?? [],
              },
            ])
          : null
      if ((partial || flow) && (!progress || progress.remaining !== (partial?.next.qty ?? '0')))
        throw Error('Inconsistent paper route receipts')
      const next = partial && progress ? { ...partial.next, progress } : null
      afterCommit(() => {
        for (const order of orders) {
          const k = key(order.account, order.instrument, order.side, order.price)
          consumed.set(k, (consumed.get(k) ?? ZERO).plus(dec(order.qty)))
        }
        if (next) tickets.set(next.id, { input, quote: next, connection })
      })
      return progress ? { ...result, route: { settled: settle, progress, ...(next ? { next } : {}) } } : result
    },
  }
}
