// SPDX-License-Identifier: AGPL-3.0-only
import type { RawPrint } from './types.ts'
import { D, ZERO, dec, type Dec, type OrderType, type Side, floorLot } from '@katanaview/ledger'
import { at } from './at.ts'

// 回放撮合的规则（纯函数，决策记录 0016）：有逐笔的区间用回放到的真实逐笔成交撮合，不按 K 线的开高低收猜；
// 没有逐笔的区间按 K 线估算，规则在文件后半（#394，决策记录 0032）。
// 一笔逐笔成交（print）按提交次序依次分给在场的委托，每笔成交的量只有一份，分完就没了（部分成交就是这么来的）。
// 规则的参照（2026-10-11 读；读不到的标「待核对」，不当成事实写）：
// - TradingView Broker emulator 帮助页：限价单有两种成交方式，「按委托价成交」与「价格越过一个最小价位才成交」；
//   滑点是「加在市价单与止损单成交价上的跳数」；执行时机可设「下一笔」。帮助页没写触价算不算成交、止损限价怎么走、
//   盘中顺序（它按 K 线），所以这几处不是它的规则。
// - NinjaTrader 论坛里官方人员说：回测的保守算法是「限价单只有价格被穿过才成交」；实时模拟与市场回放的成交
//   「用户不能改」「回放与实时的行为应当一致」。具体的模拟规则没有文档可查，**待核对**。
// - ATAS 的模拟撮合帮助里没有写成交规则，**待核对**。
// 所以下面每一条是我们自己定的，写在这里并逐条有单测（matching.test.ts）：
//  1. 只有提交时刻**之后**的逐笔参与（同一毫秒的不算：提交的那一刻成交了什么我们不知道先后）。
//  2. 市价：从下一笔起，按每笔的成交价吃掉每笔的量，直到成交完；买加滑点、卖减滑点。
//  3. 限价是吃单还是挂单，在提交、改价那一刻定（roleOf，#3255）：委托价到了对手价（买单看卖一，卖单看买一）、没有盘口时越过最新价
//     是吃单，按下一笔的成交价成交，当 taker；那一刻没有现在的价（还没行情、断线、按 K 线估算）一律是挂单。吃单只管这一刻：那一笔走完还没成交的（跑到委托价外面、量被前面的单吃光、只够一部分）
//     立即转成挂单，之后按第 4 条，按自己的委托价成交、按挂单收费。
//  4. 限价，挂着等：成交价**穿过**委托价、或者对手价到了委托价才成交，按委托价成交，当 maker；价格穿得再深也不给更好的价。
//     刚好成交在委托价上不算（排在队尾的我们不知道排在哪里，保守）；账户可以改成「触价就成交」（limitTouchFills）。
//  5. 止损（买：成交价 ≥ 触发价；卖：≤）：触发的那一笔起变成市价单，触发那笔本身也参与，按那笔的成交价（跳空会比触发价差）
//     加滑点吃量。触发以后即使成交价回头也不会撤。
//  6. 止损限价：同样触发，触发的那一笔起变成限价单，吃单还是挂单在那一刻定，按 3、4 走。
//  7. 部分成交：每笔最多吃它剩下的量；量按最小数量步长向下取整，取整成 0 就不成。
//  8. 滑点第一版默认 0 个价位。

export type PrintSide = 'buy' | 'sell' | 'unknown'
export type Print = {
  id: string
  time: number
  price: Dec
  volume: MarketVolume
  side: PrintSide
  /** 这笔成交前的买一、卖一价；数据源没给就是 null。 */
  bid: Dec | null
  ask: Dec | null
  /** 逐笔附带的标记价。独立标记价触发的委托在进入逐笔撮合前已经判过。 */
  mark?: Dec | null
  /** 断线后作废的标记价（RawPrint.oldMark）；撮合不看。 */
  oldMark?: Dec | null
}

/** 场所里一张在场的委托。filled、triggered 由撮合直接改。 */
export type EngineOrder = {
  /** 模拟策略的反手平腿在保护单之后才能吃到量。 */
  reverseClose?: boolean
  sliceStep?: Dec
  id: string
  side: Side
  type: OrderType
  qty: Dec
  filled: Dec
  limit: Dec | null
  stop: Dec | null
  triggered: boolean
  /**
   * 限价单是吃单还是挂单：场所在提交、改价那一刻按对手价定（roleOf），之后价格怎么走都不重判。
   * taker 刚越过对手价，按市场价成交，只管它参与的第一笔行情；那一笔走完剩下的一律变 maker：挂着，只按自己的限价成交。
   * 没定过的（提交时还没有价、止损限价刚触发）按第一笔参与的行情定；按 K 线估算的回测（strategy-sim）不定，照 B3。
   */
  role?: 'taker' | 'maker'
  /** 独立标记价到来时判触发。没有独立行情流的场所沿用逐笔附带的标记价或最新价。 */
  triggerOn?: 'mark'
  /** 严格晚于它的逐笔才参与。 */
  activeFrom: number
  /** 提交次序：同一笔逐笔上先来的先吃。 */
  seq: number
}

export type EngineFill = {
  orderId: string
  printId: string
  time: number
  price: Dec
  qty: Dec
  liquidity: 'maker' | 'taker'
}

export type MatchRules = {
  tickSize: Dec
  /** 0 是不取整。 */
  qtyStep: Dec
  /** 市价单与止损单成交价上加的跳数（买加卖减）。 */
  slippageTicks: number
  /** 成交价刚好在委托价上算不算成交。 */
  limitTouchFills: boolean
}

export const remaining = (order: EngineOrder): Dec => order.qty.minus(order.filled)

/** 止损和止损限价看止损价，按标记价触发的止盈看限价。 */
export function triggerReached(order: EngineOrder, price: Dec): boolean {
  if (order.type === 'limit') return order.side === 'buy' ? price.lte(order.limit!) : price.gte(order.limit!)
  return order.side === 'buy' ? price.gte(order.stop!) : price.lte(order.stop!)
}

/** 限价越没越过对手价：有买一卖一看它们，刚好等于就吃得到；没有盘口看最新价，刚好等于不知道对手在不在，当挂着。 */
export function roleOf(
  side: Side,
  limit: Dec,
  market: { bid: Dec | null; ask: Dec | null; last: Dec | null },
): 'taker' | 'maker' | undefined {
  const quote = side === 'buy' ? market.ask : market.bid
  const against = quote ?? market.last
  if (against === null) return undefined
  const beyond = side === 'buy' ? limit.gt(against) : limit.lt(against)
  return beyond || (quote !== null && limit.eq(quote)) ? 'taker' : 'maker'
}

/** 一笔成交或一个 K 线路径点的量。模拟账户共用行情，各自消费；回放只有一个账户。 */
export class MarketVolume {
  #accounts?: Map<string, Dec>
  #left: Dec | null
  available(account: string) {
    return this.#accounts?.get(account) ?? this.#left
  }

  constructor(amount: Dec | null) {
    this.#left = amount
  }

  /**
   * 普通单和强平都从这里取量。只有独立标记价没有成交量（null），沿用按需强平的口径，显式 0 不能成交。
   * 网关可能拒单或只平掉旧仓，按回调返回的实成量扣。preview 只查询，不消费。
   */
  take(want: Dec, step: Dec, account = '', execute?: ((qty: Dec) => Dec) | 'preview'): Dec {
    const left = this.available(account)
    const qty = floorLot(left !== null && left.lt(want) ? left : want, step)
    if (qty.lte(0)) return ZERO
    if (execute === 'preview') return qty
    const filled = execute ? execute(qty) : qty
    if (left !== null && filled.gt(0)) {
      if (account) {
        this.#accounts ??= new Map()
        this.#accounts.set(account, left.minus(filled))
      } else this.#left = left.minus(filled)
    }
    return filled
  }
}

/**
 * 拿一笔逐笔成交去撮合在场的委托（按 seq 从小到大）。room 给出这张委托现在最多还能成交多少（括号单的出场单受入场单
 * 已成交量约束）。有 execute 时逐张交给网关，按返回量扣减。否则返回整笔成交。会改 order.filled 与 order.triggered。
 */
export function matchPrint(
  orders: readonly EngineOrder[],
  print: Print,
  rules: MatchRules,
  room: (order: EngineOrder) => Dec = remaining,
  execute?: (fill: EngineFill) => Dec,
  account = '',
  moveStop?: (order: EngineOrder, seen: Dec, tick: Dec) => void,
  onFill?: (fill: EngineFill) => void,
  mbo?: RawPrint['mbo'],
): EngineFill[] {
  const fills: EngineFill[] = []
  const makers = new Map<string, EngineOrder>()
  const settle = (order: EngineOrder, price: Dec, liquidity: 'maker' | 'taker', want: Dec, volume = print.volume) => {
    const filled = volume.take(want, order.sliceStep ?? rules.qtyStep, account, (qty) => {
      const fill = { orderId: order.id, printId: print.id, time: print.time, price, qty, liquidity }
      if (execute) return execute(fill)
      fills.push(fill)
      return qty
    })
    if (filled.gt(0)) {
      order.filled = order.filled.plus(filled)
      if (!execute) onFill?.(fills[fills.length - 1]!)
    }
    return filled
  }
  const slip = rules.tickSize.times(rules.slippageTicks)
  for (const order of [...orders].sort(
    (a, b) => Number(!!a.reverseClose) - Number(!!b.reverseClose) || a.seq - b.seq,
  )) {
    if (print.time <= order.activeFrom) continue
    const left = remaining(order)
    if (left.lte(0)) continue
    const cap = room(order)
    if (cap.lte(0)) continue
    const buy = order.side === 'buy'

    let market = order.type === 'market'
    let limit = order.type === 'limit' ? order.limit : null
    const seen = order.triggerOn === 'mark' && print.mark ? print.mark : print.price
    if (order.type === 'stop' || order.type === 'stop_limit') {
      if (!order.triggered) {
        // 标记价缺失时不能用最新成交价推进自动规则。
        if (order.triggerOn !== 'mark' || print.mark) moveStop?.(order, seen, rules.tickSize)
        if (!triggerReached(order, seen)) continue
        order.triggered = true
      }
      if (order.type === 'stop') market = true
      else limit = order.limit
    } else if (order.type === 'limit' && order.triggerOn === 'mark' && print.mark && !order.triggered) {
      // 止盈限价按标记价触发：标记价到了限价才开始参与撮合，之后同普通限价
      if (!triggerReached(order, seen)) continue
      order.triggered = true
    }

    // 吃单只管这一笔：不管吃没吃到、吃了多少，剩下的从此挂着（量分完了也算过了这一刻）
    let taking = false
    // 还没定过身份、这一笔又没量了：不算它参与的第一笔（入场单刚把量吃完，随单的腿由场所按这一刻的价定）
    const want = cap.lt(left) ? cap : left
    if (!market && (order.role !== undefined || print.volume.take(want, ZERO, account, 'preview').gt(0))) {
      const l = limit!
      const role = order.role ?? roleOf(order.side, l, { bid: print.bid, ask: print.ask, last: print.price })
      taking = role === 'taker' && (!!mbo || !(buy ? print.price.gt(l) : print.price.lt(l)))
      order.role = 'maker'
    }

    if (mbo) {
      if (market || taking) {
        mbo.sweep(account, order.side, limit?.toNumber() ?? null, want.toNumber(), (at, amount) => {
          const size = D.min(remaining(order), room(order), dec(String(amount)))
          return size.gt(0) ? settle(order, dec(String(at)), 'taker', size, new MarketVolume(size)).toNumber() : 0
        })
      }
      if (!market && remaining(order).gt(0)) makers.set(order.id, order)
      continue
    }
    let price: Dec
    let liquidity: 'maker' | 'taker'
    if (market) {
      price = buy ? print.price.plus(slip) : print.price.minus(slip)
      liquidity = 'taker'
    } else {
      const l = limit!
      const beyond = buy ? print.price.gt(l) : print.price.lt(l)
      if (beyond) continue
      if (taking) {
        price = print.price
        liquidity = 'taker'
      } else {
        const quoted = roleOf(order.side, l, { bid: print.bid, ask: print.ask, last: null }) === 'taker'
        if (!quoted && !rules.limitTouchFills && print.price.eq(l)) continue
        price = l
        liquidity = 'maker'
      }
    }
    settle(order, price, liquidity, want)
  }
  if (mbo) {
    const limits = [...makers.values()]
      .map((order) => ({
        id: order.id,
        side: order.side,
        price: order.limit!.toNumber(),
        qty: D.min(room(order), remaining(order)).toNumber(),
        seq: order.seq,
      }))
      .filter((order) => order.qty > 0)
    const available = print.volume.available(account)?.toNumber() ?? 0
    mbo.match(account, limits, available, (id, offer) => {
      const order = makers.get(id)
      if (!order) return 0
      const want = D.min(dec(String(offer)), room(order), remaining(order))
      return want.gt(0) ? settle(order, order.limit!, 'maker', want).toNumber() : 0
    })
  }
  return fills
}

// ---- 按 K 线估算（#394，决策记录 0032）----
// 回放到的区间没有逐笔（币安永续 48 小时以前、OKX 3 个月以前）时，用已收盘的最细 K 线估算成交。规则的出处（#394 调研评论，2026-10-18 读）：
// - 路径：开盘价离最高价更近 → 开→高→低→收，否则 开→低→高→收（TradingView Pine「Broker emulator」；NinjaTrader 同理；
//   NautilusTrader 的 bar_adaptive_high_low_ordering，明说是「确定性的启发，不是真实成交序列的还原」）。
// - 量：一根的成交量平均分给四个路径点，余数给收盘点（NautilusTrader 的做法），用于部分成交。
// - 路径点之间当作连续运动：一段路径上价格穿过委托的价位就算成交。
// 下面是我们自己定的（逐条有单测，matching.test.ts）：
//  B1. 只有开盘时刻不早于提交时刻的 K 线参与（提交时正在走的那一根，它在提交以前走过哪些价我们不知道，整根不算）。
//      回放时刻停在 K 线边界上时，提交那一刻刚开盘的这一根参与：它的开盘价提交时已经看得见。
//  B2. 市价：从这一根的开盘价起，按路径点的价吃路径点的量；买加滑点、卖减滑点。
//  B3. 限价：一段路径上价格穿过委托价（买 < 委托价，卖 > 委托价）才成交，按委托价，当 maker；刚好等于最高 / 最低价不算
//      （账户设了「触价就成交」时算）。回放场所（matchBar）的单，参与的第一根一开盘就越过了的
//      是吃单，按这一段起点的价成交，剩下的从下一个点起挂着（同逐笔的第 3 条）；strategy-sim 不分，都按这一条。
//  B4. 止损：一段路径上价格到了触发价就触发，按**触发价**成交（加滑点），不按路径点的价——否则触发价 101、最高 105 的止损会算成 105。
//      这一段一开始就已经越过触发价（开盘跳空，或这张单这一段才有额度）时，按这一段起点的价成交。之后剩下的量按市价走。
//  B5. 止损限价：触发以后从触发的那个价起按限价走（同 B3，吃单还是挂单按触发的那个价定）。
//  B6. 同一根里，互斥的止盈（限价）和止损（同一张括号单的两张出场单、同一组保护单）的价位都在这一根的最低到最高之间：
//      止盈这一根不成交，让止损先走。路径顺序本身只是启发，没有证据说止盈先到；宁可少成交也不高估（同 0016）。没找到哪家文档写了这一条。
//  B7. 一个路径点上止损单先于别的单（同一段里互斥的两张都到价时止损先成交）；其余按提交次序。
//  B8. 额度（room）在每个路径点开始时取一次，这个点上别的单成交了也不加：入场单在这一段成交，它的出场单从下一个路径点起才参与
//      （同一段里价格先到哪个、后到哪个我们不知道）。
//  B9. 一个路径点一个路径点地撮合（barMatcher）：strategy-sim 在两个点之间换委托（进场成交以后才挂的止损止盈只能用后面的点和剩下的量，
//      #3041 审阅），也在这里判强平（价格走到哪、成交以后账上剩多少，#3219）。matchBar 是整根走完的写法。

/** 一根已收盘的最细 K 线：time 开盘时刻，end 收盘时刻（不含）。 */
export type BarPrint = { time: number; end: number; open: Dec; high: Dec; low: Dec; close: Dec; volume: Dec }

export type PathLeg = { leg: 'O' | 'H' | 'L' | 'C'; time: number; price: Dec; amount: Dec; volume: MarketVolume }

/** 一根 K 线的估算路径：四个点，时刻都在这一根里、严格递增，量平分（余数给收盘点）。 */
export function barPoints(bar: BarPrint): Omit<PathLeg, 'volume'>[] {
  const highFirst = bar.high.minus(bar.open).lt(bar.open.minus(bar.low))
  const span = bar.end - bar.time
  const share = bar.volume.div(4).decimalPlaces(18, D.ROUND_DOWN)
  const last = bar.volume.minus(share.times(3))
  const first = highFirst ? ('H' as const) : ('L' as const)
  const second = highFirst ? ('L' as const) : ('H' as const)
  const priceOf = (leg: 'H' | 'L') => (leg === 'H' ? bar.high : bar.low)
  const point = (leg: PathLeg['leg'], time: number, price: Dec, amount: Dec) => ({
    leg,
    time,
    price,
    amount,
  })
  return [
    point('O', bar.time, bar.open, share),
    point(first, bar.time + Math.floor(span / 3), priceOf(first), share),
    point(second, bar.time + Math.floor((2 * span) / 3), priceOf(second), share),
    point('C', bar.end - 1, bar.close, last),
  ]
}

export function freshLegs(points: readonly Omit<PathLeg, 'volume'>[]): PathLeg[] {
  return points.map((point) => ({ ...point, volume: new MarketVolume(point.amount) }))
}

export function barPath(bar: BarPrint): PathLeg[] {
  return freshLegs(barPoints(bar))
}

const isStop = (order: EngineOrder) => order.type === 'stop' || order.type === 'stop_limit'

/** 价格在 [from, to] 这一段里有没有穿过 limit（买：低于；卖：高于），touch 时等于也算。 */
function limitCrossed(side: Side, limit: Dec, from: Dec, to: Dec, touch: boolean): boolean {
  if (side === 'buy') {
    const low = D.min(from, to)
    return touch ? low.lte(limit) : low.lt(limit)
  }
  const high = D.max(from, to)
  return touch ? high.gte(limit) : high.gt(limit)
}

type BarHooks = {
  moveStop?: ((order: EngineOrder, seen: Dec, tick: Dec) => void) | undefined
  /** 限价单分吃单、挂单（EngineOrder.role）；不给就都按挂单（B3，strategy-sim）。 */
  roles?: boolean
  room: (order: EngineOrder) => Dec
  onFill?: (fill: EngineFill, order: EngineOrder) => void
  execute?: (fill: EngineFill) => Dec
  /** 价格走到 point，这张单就要触发或成交了；返回 false 是这一根到此为止，后面都不再成交。 */
  before?: (point: Dec) => boolean
  /** 这一笔要按 price 成交 qty 了，最多让它成交多少（strategy-sim：剩下的现金、旧仓平完没有）。 */
  clip?: (order: EngineOrder, qty: Dec, price: Dec) => Dec
}

/** 一根 K 线的撮合，路径点一个个走（B9）；量在几次之间共用。 */
export function barMatcher(bar: BarPrint, rules: MatchRules, legs = barPath(bar)) {
  const slip = rules.tickSize.times(rules.slippageTicks)
  const inRange = (price: Dec) => price.gte(bar.low) && price.lte(bar.high)

  /** 这一根参与的委托，按先后排好（B1、B6、B7）。 */
  const queueOf = (
    orders: readonly EngineOrder[],
    rivals: (order: EngineOrder) => readonly EngineOrder[] = () => [],
  ): EngineOrder[] => {
    const active = orders.filter((order) => bar.time >= order.activeFrom && order.qty.gt(order.filled))
    if (active.length === 0 || (active.length === 1 && active[0]!.type !== 'limit')) return active
    // B6：互斥的止损这一根会到价，而止盈这一根也会到价：止盈这一根不参与。
    const deferred = new Set(
      active
        .filter(
          (order) =>
            order.type === 'limit' &&
            limitCrossed(order.side, order.limit!, bar.low, bar.high, rules.limitTouchFills) &&
            rivals(order).some((rival) => isStop(rival) && !rival.triggered && inRange(rival.stop!)),
        )
        .map((order) => order.id),
    )
    return active
      .filter((order) => !deferred.has(order.id))
      .sort((a, b) => Number(isStop(b) && !b.triggered) - Number(isStop(a) && !a.triggered) || a.seq - b.seq)
  }

  /** 走第 k 个路径点。 */
  const step = (
    k: number,
    queue: readonly EngineOrder[],
    { moveStop, roles, room, onFill, before, clip, execute }: BarHooks,
  ): void => {
    if (queue.length === 0) return
    const leg = at(legs, k)
    const from = k === 0 ? leg.price : at(legs, k - 1).price
    const to = leg.price
    // B8：多张单先一起取额度，轮到各自成交时只能缩小。单张单没有别的成交影响额度。
    const caps = queue.length > 1 ? queue.map((order) => room(order)) : null
    for (let i = 0; i < queue.length; i++) {
      const order = at(queue, i)
      if (order.filled.gte(order.qty)) continue
      const now = room(order)
      const cap = caps && at(caps, i).lt(now) ? at(caps, i) : now
      if (cap.lte(0)) continue
      const left = order.filled.isZero() ? order.qty : remaining(order)
      const buy = order.side === 'buy'

      // 这一段里从哪个价起算：止损在这一段触发时从触发的价起，否则从这一段起点。
      let start = from
      let triggeredHere = false
      if (isStop(order) && !order.triggered) {
        moveStop?.(order, from, rules.tickSize)
        const stop = order.stop!
        const hit = buy ? D.max(from, to).gte(stop) : D.min(from, to).lte(stop)
        if (!hit) {
          moveStop?.(order, to, rules.tickSize)
          continue
        }
        const beyond = buy ? from.gte(stop) : from.lte(stop)
        start = beyond ? from : stop
        if (before && !before(start)) return
        order.triggered = true
        triggeredHere = true
      }

      // 提交时就越过现价的：从这一段的起点按市场价吃，只管它参与的第一个点；没成交完的从此挂着（同逐笔的第 3 条）
      let taking = false
      if (roles && order.type !== 'market' && order.type !== 'stop') {
        const role = order.role ?? roleOf(order.side, order.limit!, { bid: null, ask: null, last: start })
        taking = role === 'taker' && !(buy ? start.gt(order.limit!) : start.lt(order.limit!))
        order.role = 'maker'
      }

      let price: Dec
      /** 价格走到哪里时成交的；跟成交价差滑点，或者限价单开盘就越过了。 */
      let point: Dec
      let liquidity: 'maker' | 'taker'
      if (order.type === 'market' || order.type === 'stop') {
        point = triggeredHere ? start : to
        price = buy ? point.plus(slip) : point.minus(slip)
        liquidity = 'taker'
      } else {
        const limit = order.limit!
        if (!taking && !limitCrossed(order.side, limit, start, to, rules.limitTouchFills)) continue
        price = taking ? start : limit
        point = taking ? start : (buy ? start.lt(limit) : start.gt(limit)) ? start : limit
        liquidity = taking ? 'taker' : 'maker'
      }

      let interrupted = false
      const qty = leg.volume.take(cap.lt(left) ? cap : left, order.sliceStep ?? rules.qtyStep, '', (allowed) => {
        if (before && !before(point)) {
          interrupted = true
          return ZERO
        }
        const size = clip ? clip(order, allowed, price) : allowed
        return execute
          ? execute({
              orderId: order.id,
              printId: `bar:${bar.time}:${leg.leg}`,
              time: leg.time,
              price,
              qty: size,
              liquidity,
            })
          : size
      })
      if (interrupted) return
      if (qty.lte(ZERO)) continue
      order.filled = order.filled.plus(qty)
      onFill?.(
        { orderId: order.id, printId: `bar:${bar.time}:${leg.leg}`, time: leg.time, price, qty, liquidity },
        order,
      )
    }
  }

  /** 第 k 个点以后还有没有哪个点的量够成交 qty 里的一份。 */
  const fillableAfter = (k: number, qty: Dec): boolean =>
    legs.some((leg, index) => index > k && leg.volume.take(qty, rules.qtyStep, '', 'preview').gt(0))

  return { legs, queueOf, step, fillableAfter }
}

/**
 * 拿一根已收盘的 K 线按估算路径撮合在场的委托（规则 B1～B8）。rivals 给出与这张委托互斥的委托（规则 B6）；
 * room 同 matchPrint。返回这一根上的成交（时刻是路径点的时刻）。会改 order.filled 与 order.triggered。
 */
export function matchBar(
  orders: readonly EngineOrder[],
  bar: BarPrint,
  rules: MatchRules,
  room: (order: EngineOrder) => Dec = remaining,
  rivals?: (order: EngineOrder) => readonly EngineOrder[],
  onFill?: (fill: EngineFill) => void,
  legs = barPath(bar),
  moveStop?: BarHooks['moveStop'],
): EngineFill[] {
  const fills: EngineFill[] = []
  const matcher = barMatcher(bar, rules, legs)
  const queue = matcher.queueOf(orders, rivals)
  matcher.legs.forEach((_, k) =>
    matcher.step(k, queue, {
      moveStop,
      roles: true,
      room,
      onFill: (fill) => {
        fills.push(fill)
        onFill?.(fill)
      },
    }),
  )
  return fills
}
