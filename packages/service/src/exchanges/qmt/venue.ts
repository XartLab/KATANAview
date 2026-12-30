// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 这个文件里的中文字面量是写进订单备注与日志的存档文字，不随界面语言变；给用户看的话都是带 i18n 注释的 Message */
// QMT 场所（#1697，ADR 0029 与 gateway.md「订单是异步的」）：实现网关的 Venue 接口，只有网关调它；A 股规则的判断在网关里（ashare-rules.ts），
// 这里只给判断要的情形（当天涨跌停价、持仓可用数量）并把命令发给桥。做法照 OKX 场所（okx/trade/venue.ts）：
//   - 同步返回 { ok: true, pending: true } 只表示「已发出、已记进台账」；真实结果经 onUpdate 回来：
//     桥拒了（令牌、QMT 不收）→ 委托标 rejected 并写理由；发出后没回话 → 标待核实、不自动重发；重连并读完当天全量后按委托备注（clientOrderId）核实；
//   - 成交与委托状态的变化走桥的推送和场所回报写入口（venue-reports，按 clientOrderId 认领），这里不重复写。
// 桥接法：每条下单与撤单带网关签的一次性令牌（token.ts，在管理器的会话视图里签）；qmtcli 接法：经 qmtcli buy|sell|cancel，备注作 user_order_id（幂等）。
// QMT 没有改单：改价要撤单重下；只有限价单（桥发 FIX_PRICE）。

import { canon, dec, sellReservation, sellBalance, type Account, type Order } from '@katanaview/ledger'
import type {
  Venue,
  VenueFactory,
  VenueLookup,
  VenueOrderChange,
  VenueResult,
  VenueUpdate,
} from '@katanaview/execution/venues'
import type { Message } from '@katanaview/market/wire/message'
import { codeOfRef } from './mapping.ts'
import { createUnanswered, exchangeIdOf } from '../unanswered.ts'
import { LOCKED, type QmtManager, type QmtPlaceIn, type QmtSessionView } from './manager.ts'
import { LANDS_MS } from './token.ts'
import type { PublicQuotes } from './public-quotes.ts'
import { ashareContextOf, cancellableAt } from './rules.ts'

export const QMT_VENUE_ID = 'qmt'

type Fail = { ok: false; code: 'venue' | 'invalid' | 'unknown'; message: Message }
const no = (code: Fail['code'], message: Message): Fail => ({ ok: false, code, message })

const NOT_QMT: Message = /*i18n*/ { id: 'service.qmt.notQmt', message: '这不是 QMT 账户，QMT 场所不能用它下单' }
const OFFLINE: Message = /*i18n*/ {
  id: 'service.qmt.offline',
  message: 'QMT 账户没连上：到「连接」里把它连上，不能下单',
}
const XT_OFFLINE: Message = /*i18n*/ {
  id: 'service.qmt.xtOffline',
  message: '桥连着，但 QMT 客户端没连上（miniQMT 没开或没登录），不能下单',
}
const NO_AMEND: Message = /*i18n*/ { id: 'service.qmt.noAmend', message: 'QMT 不支持改单：撤掉重下' }
const NO_EXCHANGE_ID: Message = /*i18n*/ {
  id: 'service.qmt.noExchangeId',
  message: '这张单还没有 QMT 的委托号（刚发出还没回话，或回话丢了），现在撤不了：等它回话或核实后再撤',
}
const NOT_CANCELLABLE: Message = /*i18n*/ {
  id: 'service.qmt.notCancellable',
  message: '现在是集合竞价不能撤单的时段（开盘 09:20–09:30、收盘 14:57–15:00）',
}
function LIMITS_LOADING(ref: string): Message {
  return /*i18n*/ {
    id: 'service.qmt.limitsLoading',
    message: '还没取到 {ref} 今天的涨跌停价，已经去取了：稍等一下再下',
    values: { ref },
  }
}
function NO_RULES(ref: string): Message {
  return /*i18n*/ {
    id: 'service.qmt.noRules',
    message: '{ref} 不是沪深北的股票或 ETF，A 股通道认不得它的规则',
    values: { ref },
  }
}

export type QmtVenueOptions = {
  lookup: VenueLookup
  manager: QmtManager
  /** 账户来源：模拟账户是 sim，实盘是 live（venue-reports 按桥 hello 的 env 建账户）；两种各造一个场所。 */
  source: 'sim' | 'live'
  /** 记到达价用的 A 股公开行情（桥不给行情）；不给就没有到达价。 */
  quotes?: PublicQuotes
  now?: () => number
  log?: (message: string) => void
}

/** 桥的回答码 → 给人看的话（桥发回的 message 是英文或中文原文，不翻，放进占位符）。 */
function rejectionText(code: string, message: string): string {
  if (code === 'dry_run' || code === 'qmtcli') return message
  if (code === 'xt_down') return 'QMT 客户端没连上，没有下单'
  if (code === 'missing_auth' || code === 'bad_auth' || code === 'expired' || code === 'replayed')
    return `桥没有接受授权令牌（${code}）`
  return `QMT 拒绝：${message}`
}

export function createQmtVenue(options: QmtVenueOptions): Venue {
  const { lookup, manager } = options
  const now = options.now ?? (() => Date.now())
  const log = options.log ?? (() => {})
  const listeners = new Set<(update: VenueUpdate) => void>()
  const emit = (update: Partial<VenueUpdate>) => {
    const full: VenueUpdate = { fills: [], orders: [], ...update }
    for (const listener of listeners) listener(full)
  }

  function usable(account: Account): { ok: true; session: QmtSessionView } | Fail {
    if (account.external?.provider !== 'qmt') return no('venue', NOT_QMT)
    const session = manager.sessionOf(account.external.ref)
    const ready = session?.readiness()
    if (!session || ready === 'offline') return no('venue', OFFLINE)
    if (ready === 'xt_offline') return no('venue', XT_OFFLINE)
    if (ready === 'locked') return no('venue', LOCKED)
    return { ok: true, session }
  }

  const rejection = (orderId: string, why: string, at: number): VenueOrderChange => ({
    orderId,
    state: 'rejected',
    filledQty: '0',
    avgPrice: null,
    endedAt: at,
    comment: why,
  })

  /** 发出去没回话的单：什么时候发的（核实要用发出以后读的账户，不能拿发出以前的快照说「没有」）。 */
  const sentAt = new Map<string, number>()

  async function send(order: Parameters<Venue['submit']>[0], session: QmtSessionView, command: QmtPlaceIn) {
    const at = now()
    const outcome = await session.place(command)
    if (outcome.kind === 'accepted') {
      emit({
        orders: [
          {
            orderId: order.id,
            state: 'working',
            filledQty: '0',
            avgPrice: null,
            endedAt: null,
            ...(outcome.orderId ? { exchangeOrderId: outcome.orderId } : {}),
          },
        ],
        settled: [order.id],
      })
      return
    }
    if (outcome.kind === 'rejected') {
      emit({ orders: [rejection(order.id, rejectionText(outcome.code, outcome.message), at)], settled: [order.id] })
      return
    }
    // 没有回话（超时、连接断了、桥说结果不明）：不知道成没成，标待核实，不重发；下一次读完当天全量后按委托备注核实
    log(`QMT 下单没有回话（${outcome.why}），${order.id} 标待核实，按委托备注核实`)
    sentAt.set(order.id, at)
    emit({ unverified: [order.id] })
    if (session.reread) {
      asking.add(order.id)
      unanswered.lost(order.id)
    }
  }

  // ---- 对账：核实待核实的单 ----
  const undelivered = (order: Order) => {
    log(`QMT 里没有 ${order.id}（委托备注 ${lookup.clientId(order.id)}）：这张单没有送达，已标未送达，不会自动重发`)
    emit({
      orders: [rejection(order.id, '未送达：QMT 里没有这张单（发出后没有回话，核实时 QMT 说没有）', now())],
      settled: [order.id],
    })
    sentAt.delete(order.id)
  }
  const claim = (order: Order, exchangeOrderId: string) => {
    // 真实状态由场所回报（对账全量）写；这里只把「待核实」收掉并带上 QMT 的委托号
    emit({
      orders: [
        {
          orderId: order.id,
          state: order.state,
          filledQty: order.filledQty,
          avgPrice: order.avgPrice,
          endedAt: null,
          exchangeOrderId,
        },
      ],
      settled: [order.id],
    })
    sentAt.delete(order.id)
  }
  /** 模拟和实盘各有一个场所实例，各管各的单。 */
  const mine = (account: Account) => account.external?.provider === 'qmt' && account.source === options.source
  const bridgeOf = (order: Order) => {
    const account = lookup.account(order.accountId)
    const session = account && mine(account) ? manager.sessionOf(account.external!.ref) : null
    return session?.reread ? session : null
  }
  /** 经桥发的、正在核实的单。 */
  const asking = new Set<string>()
  const unanswered = createUnanswered({
    landsMs: LANDS_MS,
    // 没连上的也算在内：让 ask 把它从 asking 里拿掉，连上以后 verify 再问
    pending: () => lookup.unverified().filter((order) => asking.has(order.id)),
    ask: async (order) => {
      const session = bridgeOf(order)
      if (!session?.xtConnected()) {
        asking.delete(order.id)
        return 'offline'
      }
      const read = await session.reread!()
      const remark = lookup.clientId(order.id)
      if (!read || read.placing?.includes(remark)) return 'unknown'
      const found = read.orders.find((item) => item.remark === remark)
      if (!found) return 'missing'
      const current = lookup.unverified().find((item) => item.id === order.id)
      if (current) claim(current, found.order_id)
      return 'settled'
    },
    undelivered: (order) => {
      asking.delete(order.id)
      // 推送报过委托号的，QMT 有过它（全量只有当天的）
      const id = exchangeIdOf(order)
      if (id) claim(order, id)
      else undelivered(order)
    },
  })
  let verifying = false
  function verify() {
    if (verifying) return
    verifying = true
    try {
      for (const order of lookup.unverified()) {
        const account = lookup.account(order.accountId)
        if (!account?.external || !mine(account)) continue
        const session = manager.sessionOf(account.external.ref)
        if (!session || !session.xtConnected()) continue
        const remark = lookup.clientId(order.id)
        if ((sentAt.get(order.id) ?? 0) > session.ordersAsOf()) continue
        const found = session.orders().find((item) => item.remark === remark)
        if (found) claim(order, found.order_id)
        else if (!session.reread) undelivered(order)
        else if (!asking.has(order.id)) {
          // 上次运行留下的、断线以后重连的：现在的委托表可能是断线前的，重新问
          asking.add(order.id)
          unanswered.verify()
        }
      }
    } finally {
      verifying = false
    }
  }
  const stopWatching = manager.watch(verify)

  return {
    id: QMT_VENUE_ID,
    provider: 'qmt',
    amendInPlace: false,
    // 柜台只收限价单、没有条件单，T+1 当天买的也平不了：挂单上不能挂止盈止损
    brackets: 'none',
    source: options.source,
    tifs: ['GTC'],
    check: (account) => {
      const result = usable(account)
      return result.ok ? { ok: true } : result
    },
    validate: (order, account, amendment) => {
      if (amendment) return no('invalid', NO_AMEND)
      const result = usable(account)
      if (!result.ok) return result
      return codeOfRef(order.instrument) === null ? no('unknown', NO_RULES(order.instrument)) : { ok: true }
    },
    ashare: (account, instrument) => {
      const result = usable(account)
      if (!result.ok) return result
      const { session } = result
      const limits = session.limitsOf(instrument)
      if (!limits) return no('venue', LIMITS_LOADING(instrument))
      const position = session.positions().get(instrument)
      const held = position?.volume ?? 0
      const { qty: reserved } = sellReservation(lookup.ordersOf(account.id), account.id, instrument)
      const sellable = canon(sellBalance(dec(String(position?.canUse ?? 0)), reserved))
      const context = ashareContextOf({
        ref: instrument,
        now: now(),
        limits,
        held,
        reserved: canon(reserved),
        sellable,
      })
      return context ? { ok: true, context } : no('unknown', NO_RULES(instrument))
    },
    now: () => now(),
    configure: () => {},
    submit: (order, account): VenueResult => {
      const checked = usable(account)
      if (!checked.ok) return checked
      const code = codeOfRef(order.instrument)
      if (code === null || order.price === null) return no('invalid', NO_RULES(order.instrument))
      const command: QmtPlaceIn = {
        code,
        side: order.side,
        qty: Number(order.qty),
        price: order.price,
        // 委托备注就是网关的 clientOrderId：推送与对账都靠它认出这是我们下的单
        remark: lookup.clientId(order.id),
      }
      void send(order, checked.session, command)
      return { ok: true, pending: true }
    },
    amend: () => no('invalid', NO_AMEND),
    cancel: (orderId) => {
      const order = lookup.order(orderId)
      const account = order ? lookup.account(order.accountId) : undefined
      if (!order || !account) return null
      const checked = usable(account)
      if (!checked.ok) return checked
      if (!order.exchangeOrderId) return no('venue', NO_EXCHANGE_ID)
      if (!cancellableAt(order.instrument, now())) return no('venue', NOT_CANCELLABLE)
      void checked.session.cancel(order.exchangeOrderId).then((reply) => {
        if (reply.kind === 'unknown') return log(`QMT 撤单没有回话：${reply.why}，以 QMT 的实际委托为准`)
        if (reply.kind === 'ok') return
        log(`QMT 撤单没成功（${reply.code} ${reply.message}）：${order.id}`)
        const current = lookup.order(order.id)
        if (!current) return
        // 状态不变（还在场上），只把撤不掉的原因写在备注里
        emit({
          orders: [
            {
              orderId: current.id,
              state: current.state,
              filledQty: current.filledQty,
              avgPrice: current.avgPrice,
              endedAt: null,
              comment: `撤单没成功：${rejectionText(reply.code, reply.message)}`,
            },
          ],
        })
      })
      return { ok: true, pending: true }
    },
    watch: (account, instrument) => {
      // 问到哪个品种就去取它今天的涨跌停价、订它的行情：下单时同步要用
      if (account.external?.provider !== 'qmt') return
      options.quotes?.watch(instrument)
      manager.sessionOf(account.external.ref)?.limitsOf(instrument)
    },
    quote: (_account, instrument) => {
      options.quotes?.watch(instrument)
      return options.quotes?.get(instrument) ?? null
    },
    knows: (orderId) => lookup.order(orderId) !== undefined,
    restore: () => ({ ok: true }),
    lastTime: () => null,
    lastPrice: (account, instrument) => {
      // 桥不给行情：没有最新价（不猜）；顺便把涨跌停价去取好
      if (account.external?.provider === 'qmt') manager.sessionOf(account.external.ref)?.limitsOf(instrument)
      return null
    },
    onUpdate: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      stopWatching()
      unanswered.dispose()
      listeners.clear()
    },
  }
}

/** 装配口：模拟与实盘各一个场所（同一个 provider 下按账户来源分，网关据此找）。 */
export const qmtVenueFactories = (
  manager: QmtManager,
  extra: Pick<QmtVenueOptions, 'now' | 'log' | 'quotes'> = {},
): VenueFactory[] =>
  (['sim', 'live'] as const).map(
    (source): VenueFactory =>
      (lookup) =>
        createQmtVenue({ lookup, manager, source, ...extra }),
  )
