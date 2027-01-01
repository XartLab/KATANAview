// SPDX-License-Identifier: AGPL-3.0-only
// 交易所场所，各家共用（#3579）：实现网关的 Venue，只有网关调它；发什么请求由各家的 TradePort 定。
// 语义同 okx/trade/venue.ts（docs/architecture/trading/gateway.md「订单是异步的」）：
//   - 同步返回的 pending 只表示「已发出、已记进台账」，真实结果经 onUpdate 回来；
//   - 被拒：委托标 rejected，理由写进备注；
//   - 没有回话：标「待核实」，不自动重发，按我们给的客户端单号去查；查不到标「未送达」；
//   - 撤单以后再查一次，以查回来的为准，不拿「撤单收下了」当撤掉了；
//   - 成交走账户推送和场所回报写入口，这里不重复写。
// 止盈止损声明 emulate：入场单成交了，网关才按成交量把它们作为只减仓单发出来，这里就是普通的限价单和条件单，真挂在交易所。
import type { RetryClock } from './retry-clock.ts'
import type {
  Venue,
  VenueLookup,
  VenueOrderChange,
  VenueOrderIn,
  VenueQuote,
  VenueResult,
  VenueUpdate,
} from '@katanaview/execution/venues'
import { canon, dec, isMultiple, type Account, type DirectExchange, type Order } from '@katanaview/ledger'
import type { Message, Text } from '@katanaview/market/wire/message'
import type { RejectCode } from '@katanaview/market/wire/trading'
import type { TradeSession } from './account-manager.ts'
import type { TradeOutcome } from './direct.ts'
import { createUnanswered, exchangeIdOf, wasThere } from './unanswered.ts'

/* oxlint-disable katana-i18n/no-cjk-literal -- 这个文件里的中文字面量是写进订单备注与日志的存档文字，不随界面语言变；给人看的消息都用描述符 */

/** 下单规则，数量都是基础币；交易所没给的不写，不猜。 */
export type OrderRules = {
  kind: 'spot' | 'perp'
  qtyStep?: string
  minQty?: string
  maxQty?: string
  /** 市价单另有一套的才写。 */
  marketStep?: string
  marketMax?: string
  /** 最小下单金额（计价币）。 */
  minNotional?: string
}

export type OrderKey = {
  instrument: string
  clientId: string
  /** 交易所的委托号；还没收到过是 null。 */
  exchangeId: string | null
  /** 条件单（止损、止损限价）：有的交易所另有一套接口。 */
  stop: boolean
}

export type PlaceOrder = OrderKey &
  Pick<
    VenueOrderIn,
    'side' | 'type' | 'qty' | 'price' | 'stopPrice' | 'tif' | 'posSide' | 'reduceOnly' | 'triggerPxType'
  >

/** 查回来的一张单；triggered 是条件单已经触发，结果看它触发出来的那张。 */
export type FoundOrder = {
  /** 条件单还没触发时没有普通委托号，是 null。 */
  exchangeId: string | null
  state: 'working' | 'partial' | 'filled' | 'canceled' | 'rejected' | 'triggered'
  filledQty: string
  avgPrice: string | null
  updatedAt: number
  /** 它现在的数量与价格；改单没回话时靠它看改成了没有。给不出的不带。 */
  terms?: { qty: string; price: string | null; stopPrice: string | null }
}

export type AmendOutcome =
  /** 换了新单的带上新的委托号；note 是成了但要告诉人的话。 */
  | { kind: 'ok'; data: { exchangeId?: string }; note?: string }
  | Exclude<TradeOutcome<unknown>, { kind: 'ok' }>
  /** 旧的撤了，新的没挂上：这张单没了。 */
  | { kind: 'lost'; message: string }

/** 各家写的下单口子；不抛错，没有回话是 unknown。只有这个场所和急停直连调它。 */
export type TradePort = {
  place(order: PlaceOrder): Promise<TradeOutcome<{ exchangeId: string }>>
  /** 不能原地改的由各家自己换一张新的，对外还是这一张。 */
  amend(
    order: PlaceOrder & { filledQty: string },
    next: { qty: string; price: string | null; stopPrice: string | null },
  ): Promise<AmendOutcome>
  cancel(key: OrderKey): Promise<TradeOutcome<unknown>>
  /** 没有这张单是 data: null。 */
  find(key: OrderKey): Promise<TradeOutcome<FoundOrder | null>>
}

export type MarkSource = {
  watch(instrument: string): void
  price(instrument: string): { price: string; time: number } | null
}

export type AsyncVenueOptions = {
  provider: DirectExchange
  label: Text
  /** 写进委托备注的交易所名：备注是存档文字，不随界面语言变。 */
  noteName: string
  /** 发出去没回话的单，这家最晚多久还可能收下，毫秒（unanswered.ts）。 */
  landsMs: number
  retryClock?: RetryClock
  lookup: VenueLookup
  session: (identity?: { uid: string; env: string }) => TradeSession<TradePort> | null
  watch: (listener: () => void) => () => void
  /** 目录还没读到是 loading，没有这个品种是 null。 */
  rules: (instrument: string) => OrderRules | null | 'loading'
  /** 算市价单风险用的价：合约是标记价，现货是最新价。 */
  mark?: MarkSource
  quote?: (instrument: string) => VenueQuote | null
  /** 哪些品种不能随单带止盈止损、不能同时挂一对（types.ts 的 Venue.noLinkedExits）。 */
  noLinkedExits?: Venue['noLinkedExits']
  tifs: NonNullable<Venue['tifs']>
  triggerPxTypes: NonNullable<Venue['triggerPxTypes']>
  now?: () => number
  log?: (message: string) => void
}

/** 撤单收下了、查回来还挂着的隔这么久再查（同 okx/trade/venue.ts）。 */
const LOOK_AGAIN_MS = 300
const LOOKS = 3
/**
 * 改单没回话，隔多久查一次改成了没有；每次翻倍，最多隔这么久。
 * 起步值，待定（#3648）：第 1、3、7 秒各查一次，币安 6 秒内还可能收下（landsMs），第 7 秒那次就能下结论。
 */
const AMEND_ASK_MS = 1_000
const AMEND_ASK_MAX_MS = 30_000

const no = (code: RejectCode, message: Message): { ok: false; code: RejectCode; message: Message } => ({
  ok: false,
  code,
  message,
})
const isStop = (order: Pick<Order, 'type'>) => order.type === 'stop' || order.type === 'stop_limit'
const isOpen = (found: FoundOrder) => found.state === 'working' || found.state === 'partial'
const isEnded = (order: Pick<Order, 'state'>) => ['filled', 'canceled', 'rejected'].includes(order.state)
const whyOf = (outcome: Exclude<TradeOutcome<unknown>, { kind: 'ok' }>) =>
  outcome.kind === 'rejected' ? `${outcome.code} ${outcome.message}` : `没有回话：${outcome.message}`

export function createAsyncVenue(options: AsyncVenueOptions): Venue {
  const { lookup, provider, label, noteName } = options
  const now = options.now ?? (() => Date.now())
  const log = options.log ?? (() => {})
  const listeners = new Set<(update: VenueUpdate) => void>()
  let closed = false
  const emit = (update: Partial<VenueUpdate>) => {
    for (const listener of listeners) listener({ fills: [], orders: [], ...update })
  }

  const offline: Message = /*i18n*/ {
    id: 'service.exchange.trade.offline',
    message: '{exchange}账户没连上，不能下单',
    values: { exchange: label },
  }
  const noRules: Message = /*i18n*/ {
    id: 'service.exchange.trade.noRules',
    message: '{exchange}的品种目录还没读到，稍后再试',
    values: { exchange: label },
  }
  const noOrder: Message = /*i18n*/ { id: 'service.exchange.trade.noOrder', message: '没有这张订单' }

  /** 这个账户自己的会话：交易所、uid、环境三样都对上才给，绝不退到别的账户。 */
  function usable(account: Account): { ok: true; trade: TradePort } | ReturnType<typeof no> {
    const [head, uid, env] = (account.external?.ref ?? '').split(':')
    if (account.external?.provider !== provider || head !== provider || !uid || !env)
      return no(
        'venue',
        /*i18n*/ {
          id: 'service.exchange.trade.notOurs',
          message: '这不是{exchange}账户，不能从这里下单',
          values: { exchange: label },
        },
      )
    const session = options.session({ uid, env })
    if (!session || session.uid !== uid || session.env !== env) return no('venue', offline)
    // 场所只接模拟环境（source 是 sim）；万一账户来源标错，也不让单落到实盘
    if (session.env !== 'demo') return no('venue', offline)
    if (!session.permissions.includes('trade'))
      return no(
        'venue',
        /*i18n*/ {
          id: 'service.exchange.noTradePermission',
          message: '这把密钥没有交易权限，不能下单：到{exchange}的 API 管理里给它交易权限',
          values: { exchange: label },
        },
      )
    return { ok: true, trade: session.trade }
  }

  function checkSize(order: { instrument: string; type: Order['type']; qty: string; price: string | null }) {
    const rules = options.rules(order.instrument)
    if (rules === 'loading') return no('venue', noRules)
    if (rules === null)
      return no(
        'unknown',
        /*i18n*/ {
          id: 'service.exchange.trade.noInstrument',
          message: '{exchange}的品种目录里没有 {ref}',
          values: { exchange: label, ref: order.instrument },
        },
      )
    const market = order.type === 'market' || order.type === 'stop'
    const qty = dec(order.qty)
    const step = (market ? rules.marketStep : undefined) ?? rules.qtyStep
    const max = (market ? rules.marketMax : undefined) ?? rules.maxQty
    if (step && dec(step).gt(0) && !isMultiple(qty, dec(step)))
      return no(
        'invalid',
        /*i18n*/ {
          id: 'service.exchange.trade.badStep',
          message: '数量 {qty} 不是最小步长 {step} 的整数倍',
          values: { qty: order.qty, step },
        },
      )
    if (rules.minQty && qty.lt(dec(rules.minQty)))
      return no(
        'invalid',
        /*i18n*/ {
          id: 'service.exchange.trade.tooSmall',
          message: '数量 {qty} 低于最小下单量 {min}',
          values: { qty: order.qty, min: rules.minQty },
        },
      )
    if (max && dec(max).gt(0) && qty.gt(dec(max)))
      return no(
        'invalid',
        /*i18n*/ {
          id: 'service.exchange.trade.tooLarge',
          message: '数量 {qty} 超过一张单的上限 {max}',
          values: { qty: order.qty, max },
        },
      )
    return { ok: true as const, rules }
  }

  const keyOf = (order: Order): OrderKey => ({
    instrument: order.instrument,
    // 别的程序下的单没有我们的号，只能按交易所的委托号
    clientId: order.by === 'external' ? '' : lookup.clientId(order.id),
    exchangeId: exchangeIdOf(order),
    stop: isStop(order),
  })

  const same = (order: Order, patch: Partial<VenueOrderChange> = {}): VenueOrderChange => ({
    orderId: order.id,
    state: order.state,
    filledQty: order.filledQty,
    avgPrice: order.avgPrice,
    endedAt: null,
    ...patch,
  })
  const found = (order: Order, data: FoundOrder): VenueOrderChange => {
    if (data.state === 'triggered') return same(order)
    return {
      orderId: order.id,
      state: data.state,
      filledQty: data.filledQty,
      avgPrice: data.avgPrice,
      endedAt: isOpen(data) ? null : data.updatedAt,
      ...(data.exchangeId === null ? {} : { exchangeOrderId: data.exchangeId }),
    }
  }

  async function send(order: VenueOrderIn, trade: TradePort) {
    const outcome = await unanswered.sending(order.id, () =>
      trade.place({
        ...order,
        clientId: lookup.clientId(order.id),
        exchangeId: null,
        stop: isStop(order),
      }),
    )
    if (outcome.kind === 'ok') return emit({ settled: [order.id] })
    if (outcome.kind === 'unknown') {
      log(`下单没有回话（${outcome.message}），${order.id} 标待核实`)
      emit({ unverified: [order.id] })
      return unanswered.lost(order.id)
    }
    const booked = lookup.order(order.id)
    emit({
      orders: booked
        ? [
            same(booked, {
              state: 'rejected',
              endedAt: now(),
              comment: `${noteName}拒绝：${outcome.message}（${outcome.code}）`,
            }),
          ]
        : [],
      settled: [order.id],
    })
  }

  // ---- 核实没有回话的单 ----

  const unanswered = createUnanswered({
    landsMs: options.landsMs,
    clock: options.retryClock,
    pending: () =>
      lookup.unverified().filter((order) => lookup.account(order.accountId)?.external?.provider === provider),
    async ask(order) {
      const account = lookup.account(order.accountId)
      const checked = account ? usable(account) : null
      if (!checked?.ok) return 'offline'
      const outcome = await checked.trade.find(keyOf(order))
      if (outcome.kind !== 'ok') return 'unknown'
      if (outcome.data === null) return 'missing'
      // 问的时候推送可能已经改过它：用现在的那份
      emit({ orders: [found(lookup.order(order.id) ?? order, outcome.data)], settled: [order.id] })
      return 'settled'
    },
    undelivered(order) {
      const booked = lookup.order(order.id) ?? order
      emit({
        orders: wasThere(booked)
          ? []
          : [same(booked, { state: 'rejected', endedAt: now(), comment: `未送达：${noteName}里没有这张单` })],
        settled: [order.id],
      })
    },
  })

  /** 撤单，再查它现在怎样，以查回来的为准。 */
  async function cancel(order: Order, trade: TradePort) {
    const key = keyOf(order)
    const outcome = await trade.cancel(key)
    let look = await trade.find(key)
    for (
      let tries = 1;
      outcome.kind === 'ok' && tries < LOOKS && !(look.kind === 'ok' && look.data && !isOpen(look.data));
      tries += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))
      look = await trade.find(key)
    }
    const why = outcome.kind === 'ok' ? '撤单收下了，没查到结果' : whyOf(outcome)
    const booked = lookup.order(order.id)
    if (!booked) return
    if (look.kind !== 'ok' || !look.data || look.data.state === 'triggered')
      return emit({ cancelFailed: [{ orderId: order.id, why }] })
    if (isOpen(look.data)) return emit({ cancelFailed: [{ orderId: order.id, why, live: true }] })
    const clean = look.data.state === 'canceled' && outcome.kind !== 'rejected'
    emit({
      orders: [found(booked, look.data)],
      ...(clean && dec(look.data.filledQty).isZero()
        ? { cancelConfirmed: [order.id] }
        : outcome.kind === 'rejected'
          ? { cancelFailed: [{ orderId: order.id, why }] }
          : {}),
    })
  }

  /** 每张单改到第几次：后一次改单发出去，前一次就不用再查了。 */
  const amendTurns = new Map<string, number>()

  async function amend(order: Order, trade: TradePort, patch: { qty?: string; price?: string; stopPrice?: string }) {
    const next = {
      qty: patch.qty ?? order.qty,
      price: patch.price ?? order.price,
      stopPrice: patch.stopPrice ?? order.stopPrice,
    }
    const turn = (amendTurns.get(order.id) ?? 0) + 1
    amendTurns.set(order.id, turn)
    const sentAt = now()
    const outcome = await trade.amend(
      {
        ...order,
        ...keyOf(order),
        tif: options.tifs.find((tif) => tif === order.tif),
        triggerPxType: order.triggerPxType ?? undefined,
      },
      next,
    )
    const booked = lookup.order(order.id)
    if (!booked) return
    if (outcome.kind === 'ok') {
      if (isEnded(booked)) return
      // 条件单、换出来的新单不一定有推送，改成了什么由这里写
      return emit({
        orders: [
          same(booked, {
            qty: next.qty,
            ...(next.price === null ? {} : { price: next.price }),
            ...(next.stopPrice === null ? {} : { stopPrice: next.stopPrice }),
            ...(outcome.data.exchangeId ? { exchangeOrderId: outcome.data.exchangeId } : {}),
            ...(outcome.note ? { comment: outcome.note } : {}),
          }),
        ],
      })
    }
    if (outcome.kind === 'lost') {
      const why = `改单时旧单已撤，新单没挂上，这张单没有了：${outcome.message}`
      log(`${order.id} ${why}`)
      return emit({
        amendRejected: order.id,
        orders: isEnded(booked) ? [] : [same(booked, { state: 'canceled', endedAt: now(), comment: why })],
        cancelFailed: [{ orderId: order.id, why }],
      })
    }
    const rejected = outcome.kind === 'rejected'
    emit({
      ...(rejected ? { amendRejected: order.id } : {}),
      orders: [
        same(booked, {
          comment: rejected
            ? `${noteName}拒绝改单：${outcome.message}（${outcome.code}）`
            : `改单没有回话：${outcome.message}，以${noteName}的实际委托为准`,
        }),
      ],
    })
    if (!rejected) await settleAmend(order, trade, next, sentAt + options.landsMs, turn)
  }

  /** 改单没有回话：查到改成了、没改成或这张单结束了为止。一直没个结果的话这张单就再也改不了（#3619）。 */
  async function settleAmend(
    order: Order,
    trade: TradePort,
    next: { qty: string; price: string | null; stopPrice: string | null },
    /** 过了这一刻交易所不会再收下那次改单，还是旧价就是没改成。 */
    deadline: number,
    turn: number,
  ) {
    const equal = (a: string | null, b: string | null) => a === b || (a !== null && b !== null && dec(a).eq(b))
    const reached = (terms: { qty: string; price: string | null; stopPrice: string | null }) =>
      equal(terms.qty, next.qty) &&
      (next.price === null || equal(terms.price, next.price)) &&
      (next.stopPrice === null || equal(terms.stopPrice, next.stopPrice))
    // 不用再查了：单结束了、推送已经写成新的、或者又改了一次
    const over = (booked: Order | undefined): booked is undefined =>
      closed || !booked || isEnded(booked) || reached(booked) || amendTurns.get(order.id) !== turn
    for (let wait = AMEND_ASK_MS; !closed; wait = Math.min(wait * 2, AMEND_ASK_MAX_MS)) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, wait)
        ;(timer as { unref?: () => void }).unref?.()
      })
      const booked = lookup.order(order.id)
      if (over(booked)) return
      const askedAt = now()
      const look = await trade.find(keyOf(booked))
      const latest = lookup.order(order.id)
      if (over(latest)) return
      if (look.kind !== 'ok' || !look.data?.terms || !isOpen(look.data)) continue
      const { terms } = look.data
      if (reached(terms))
        return emit({
          orders: [
            same(latest, {
              qty: next.qty,
              ...(next.price === null ? {} : { price: next.price }),
              ...(next.stopPrice === null ? {} : { stopPrice: next.stopPrice }),
            }),
          ],
        })
      if (askedAt < deadline) continue
      log(`${order.id} 改单没有回话，查过了，没有改成`)
      return emit({
        amendRejected: order.id,
        orders: [same(latest, { comment: `改单没有回话，查过了，没有改成，可以再改` })],
      })
    }
  }

  const stopWatching = options.watch(unanswered.verify)

  return {
    id: provider,
    provider,
    source: 'sim',
    tifs: options.tifs,
    triggerPxTypes: options.triggerPxTypes,
    brackets: 'emulate',
    ...(options.noLinkedExits ? { noLinkedExits: options.noLinkedExits } : {}),
    reduceOnly: true,
    check: (account) => {
      const checked = usable(account)
      return checked.ok ? { ok: true } : checked
    },
    validate: (order, account, amendment) => {
      const checked = usable(account)
      if (!checked.ok) return checked
      if (amendment && !amendment.quantityChanged) return { ok: true }
      const sized = checkSize(order)
      if (!sized.ok) return sized
      const price = order.price ?? options.mark?.price(order.instrument)?.price ?? null
      if (!amendment && order.type === 'market' && price === null) {
        options.mark?.watch(order.instrument)
        return no(
          'venue',
          /*i18n*/ {
            id: 'service.exchange.trade.noMarkPrice',
            message: '拿不到 {ref} 的最新价，算不出风险：已经开始订阅，稍等一下再下',
            values: { ref: order.instrument },
          },
        )
      }
      const { minNotional } = sized.rules
      // 只减仓的不受最小金额限制的交易所不少，这里不知道是不是只减仓：只对有自己价的限价单先拦，别的由交易所说
      if (
        minNotional &&
        order.type === 'limit' &&
        price !== null &&
        dec(order.qty).times(dec(price)).lt(dec(minNotional))
      )
        return no(
          'invalid',
          /*i18n*/ {
            id: 'service.exchange.trade.minNotional',
            message: '下单金额 {amount} 低于最小金额 {min}',
            values: { amount: canon(dec(order.qty).times(dec(price))), min: minNotional },
          },
        )
      return { ok: true }
    },
    now: () => now(),
    configure: () => {},
    submit: (order, account): VenueResult => {
      const checked = usable(account)
      if (!checked.ok) return checked
      const sized = checkSize(order)
      if (!sized.ok) return sized
      // 仓位上的一对止盈止损（link 是 oco）各是一张只减仓单：一张把仓位平掉，另一张由网关撤（sweepClosedExits）
      if (order.bracket || order.oco)
        return no(
          'invalid',
          /*i18n*/ {
            id: 'service.exchange.trade.noPair',
            message: '{exchange}账户的止盈止损要一张一张下',
            values: { exchange: label },
          },
        )
      void send(order, checked.trade)
      return { ok: true, pending: true }
    },
    amend: (orderId, patch) => {
      const order = lookup.order(orderId)
      const account = order ? lookup.account(order.accountId) : undefined
      if (!order || !account) return no('unknown', noOrder)
      const checked = usable(account)
      if (!checked.ok) return checked
      if (patch.qty !== undefined) {
        const sized = checkSize({ ...order, qty: patch.qty })
        if (!sized.ok) return sized
      }
      void amend(order, checked.trade, patch)
      return { ok: true, pending: true }
    },
    cancel: (orderId) => {
      const order = lookup.order(orderId)
      const account = order ? lookup.account(order.accountId) : undefined
      if (!order || !account) return null
      const checked = usable(account)
      if (!checked.ok) return checked
      void cancel(order, checked.trade)
      return { ok: true, pending: true }
    },
    watch: (_account, instrument) => options.mark?.watch(instrument),
    knows: (orderId) => lookup.order(orderId) !== undefined,
    restore: () => ({ ok: true }),
    lastTime: () => null,
    quote: (_account, instrument) => options.quote?.(instrument) ?? null,
    lastPrice: (_account, instrument) => {
      options.mark?.watch(instrument)
      return options.mark?.price(instrument)?.price ?? null
    },
    verify: () => {
      if (!closed) unanswered.verify()
    },
    onUpdate: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    dispose() {
      closed = true
      stopWatching()
      unanswered.dispose()
      listeners.clear()
    },
  }
}
