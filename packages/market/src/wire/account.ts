// SPDX-License-Identifier: AGPL-3.0-only
import type { Message, Text } from './message.ts'
import type { ServedStatusListener } from './source.ts'

// 交易所账户的线上形状（#405，只读）：余额、持仓、委托、成交的快照与增量，以及一个纯函数 applyAccountEvent 把事件折成状态。
// 服务（对账之后发快照、推送时发增量）和前端（收事件、画界面）用同一个折叠函数，所以两边的状态一定一样。
// 这个目录只有类型和纯函数（依赖规则 market-wire-pure）；密钥不在这里：账户事件里没有任何凭据，线上也没有地方放凭据（填密钥走服务的
// 配置接口，不走 WebSocket，见 docs/architecture/local-service.md）。
//
// 数量与价格都换成了数字（OKX 给的是十进制字符串；展示用双精度够了，将来记账要精确值时在台账那边另说）。
// 单位沿用 OKX 的原样：永续的数量是「张」、现货是基础币；这里不换算，换算要品种目录里的面值，界面显示时标上单位。

/** 账户的配置：层级、持仓模式、权限。净持仓和双向持仓都支持，界面只显示是哪种；读到认不得的持仓模式时，服务在 trading 能力里写原因，不替用户改。 */
export type AccountConfig = {
  /** 账户编号（模拟盘与实盘分开）。 */
  uid: string
  /** 账户层级的原值（OKX 的 acctLv：1 简单、2 单币种保证金、3 跨币种保证金、4 组合保证金）。 */
  level: string
  levelName: Text
  /** 持仓模式的原值：net_mode 净持仓、long_short_mode 双向持仓。 */
  positionMode: string
  positionModeName: Text
  /** 这把密钥的权限（read_only、trade、withdraw）；有 trade 或 withdraw 时界面提醒换只读密钥。 */
  permissions: string[]
  /** 模拟盘还是实盘。这一版只接模拟盘，服务拒绝实盘。 */
  demo: boolean
}

export type AccountBalance = {
  ccy: string
  /** 币种权益、现金余额、可用、冻结（这个币种自己的数量）。 */
  equity: number
  cash: number
  available: number
  frozen: number
  /** 折合美元的权益与未实现盈亏。 */
  equityUsd: number
  unrealizedPnl: number
  updatedAt: number
}

export type AccountPosition = {
  /** 持仓编号（OKX 的 posId；没有时用 品种:方向:保证金模式 拼）。 */
  id: string
  instId: string
  /** 对应我们的品种（图表能打开它）；不认识的品种类型（交割、期权）是 null。 */
  ref: string | null
  /** OKX 的产品类型：SPOT、MARGIN、SWAP、FUTURES、OPTION。 */
  type: string
  /** 带方向的数量：多仓正、空仓负，永续是张数。交易所的单向（pos 带正负）和双向（看 posSide）在解析时统一成它，后面不再另看方向。 */
  qty: number
  avgPrice: number | null
  markPrice: number | null
  unrealizedPnl: number | null
  liquidationPrice: number | null
  leverage: number | null
  /** 维持保证金率，1 是 100%；占用保证金（全仓 imr、逐仓 margin）。交易所没给是 null。 */
  marginRatio: number | null
  margin: number | null
  marginMode: string
  updatedAt: number
}

/** 委托在途的两个状态；别的都是终态（filled、canceled……）。 */
export const LIVE_ORDER_STATES: readonly string[] = ['live', 'partially_filled']

export type AccountOrder = {
  id: string
  /** 客户端委托号（clOrdId），没有是空串。 */
  clientId: string
  /** 算法单生成的普通委托还带有父单号，独立于子单自己的 clOrdId。 */
  algoId?: string
  algoClOrdId?: string
  instId: string
  ref: string | null
  side: 'buy' | 'sell'
  /** limit、market、post_only、fok、ioc…… 原样。 */
  kind: string
  state: string
  price: number | null
  size: number
  filled: number
  avgFillPrice: number | null
  /** 下单时带的 tag。是不是我们的见 external。 */
  tag: string
  /** 不是我们（KATANA）的 tag 下的单：别的程序、网页端或手机端下的。检测并告警，不拦截。 */
  external: boolean
  /** 只减仓；交易所没给是 undefined。 */
  reduceOnly?: boolean
  createdAt: number
  updatedAt: number
}

export type AccountFill = {
  /** `${instId}:${tradeId}`：对账补上来的和推送来的靠它去重。 */
  id: string
  tradeId: string
  orderId: string
  clientId: string
  instId: string
  ref: string | null
  side: 'buy' | 'sell'
  price: number
  size: number
  /** 手续费（OKX 的符号：负数是付出）与币种。 */
  fee: number
  feeCcy: string
  /** maker、taker，认不出是 unknown。 */
  liquidity: 'maker' | 'taker' | 'unknown'
  tag: string
  external: boolean
  time: number
}

export type AccountAlert = {
  /** 稳定的编号（external:<委托号>）：同一笔外部下单只告警一次。 */
  id: string
  kind: 'external_order'
  message: Message
  instId: string
  orderId: string
  time: number
  /** 哪个账户（<provider>:<uid>:<env>）：几个账户同时连着时告警合在一处，要写得出是谁的。 */
  account?: string
}

export type AccountState = {
  config: AccountConfig | null
  /** 折合美元的总权益；还没拿到是 null。 */
  equityUsd: number | null
  balances: AccountBalance[]
  positions: AccountPosition[]
  /** 在途的全留着，终态的只留最近的一些。 */
  orders: AccountOrder[]
  /** 按时间升序，只留最近的一些。 */
  fills: AccountFill[]
  alerts: AccountAlert[]
  /** 最近一次用 REST 全量对账的时刻；还没对过是 null。 */
  syncedAt: number | null
}

export const emptyAccountState = (): AccountState => ({
  config: null,
  equityUsd: null,
  balances: [],
  positions: [],
  orders: [],
  fills: [],
  alerts: [],
  syncedAt: null,
})

/**
 * 账户事件（account.watch 通道上每个 data 帧一个）。订阅后的第一条一定是 snapshot（整个状态）；之后是增量，同一个键后到的覆盖先到的。
 * 通道被服务结束（客户端读得太慢）时，客户端重订会拿到新的 snapshot，所以增量丢了也不会错。
 */
export type AccountEvent =
  | { type: 'snapshot'; state: AccountState }
  | { type: 'config'; config: AccountConfig }
  | { type: 'balances'; equityUsd: number | null; balances: AccountBalance[] }
  | { type: 'positions'; positions: AccountPosition[] }
  | { type: 'orders'; orders: AccountOrder[] }
  | { type: 'fills'; fills: AccountFill[] }
  | { type: 'alert'; alert: AccountAlert }

/** 账户数据源：订阅账户（先 snapshot，之后增量）；还没连上、断了时 onStatus(false, 原因)。 */
export type AccountFeed<Status = ServedStatusListener> = {
  /** connection：同时连着几个账户时只看这个连接的；不给就是合起来看。 */
  subscribe(onEvent: (event: AccountEvent) => void, onStatus: Status, connection?: string): () => void
}

/** 终态的委托最多留多少、成交最多留多少、告警最多留多少。服务和前端用同一组数，状态才一样。 */
export const ORDERS_KEEP = 200
export const FILLS_KEEP = 500
export const ALERTS_KEEP = 50

/** 我们（KATANA）下单带的 tag（≤16 个字母数字）。账户只读这一版没有下单；写在这里是因为「外部下单」的判断要它，下单那一版也用它。 */
export const KATANA_ORDER_TAG = 'katanaConsole'
export const isOwnTag = (tag: string): boolean => tag === KATANA_ORDER_TAG

export const isLiveOrder = (order: Pick<AccountOrder, 'state'>): boolean => LIVE_ORDER_STATES.includes(order.state)

/** 同一个键后到的覆盖先到的；保持原来的先后，新键排在后面。 */
function upsert<T>(current: readonly T[], incoming: readonly T[], key: (item: T) => string): T[] {
  if (incoming.length === 0) return current as T[]
  // 只给新来的建索引：一条推送通常只有一项，现有的几百项每次都重建索引，推送成批到时会卡住主线程
  const fresh = new Map(incoming.map((item) => [key(item), item]))
  const next = current.map((item) => {
    const id = key(item)
    const latest = fresh.get(id)
    if (latest === undefined) return item
    fresh.delete(id)
    return latest
  })
  for (const item of fresh.values()) next.push(item)
  return next
}

function trimOrders(orders: AccountOrder[]): AccountOrder[] {
  const terminal = orders.filter((order) => !isLiveOrder(order))
  if (terminal.length <= ORDERS_KEEP) return orders
  const drop = new Set(
    terminal
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(0, terminal.length - ORDERS_KEEP)
      .map((order) => order.id),
  )
  return orders.filter((order) => !drop.has(order.id))
}

/** 把一个事件折进状态（纯函数，不改传入的对象）。 */
export function applyAccountEvent(state: AccountState, event: AccountEvent): AccountState {
  switch (event.type) {
    case 'snapshot':
      return event.state
    case 'config':
      return { ...state, config: event.config }
    case 'balances':
      return {
        ...state,
        equityUsd: event.equityUsd ?? state.equityUsd,
        // 权益、现金都为 0 的币种不留（OKX 会推一个清零的条目来表示「没有了」）。
        balances: upsert(state.balances, event.balances, (item) => item.ccy).filter(
          (item) => item.equity !== 0 || item.cash !== 0,
        ),
      }
    case 'positions':
      // 数量为 0 = 平掉了。
      return {
        ...state,
        positions: upsert(state.positions, event.positions, (item) => item.id).filter((item) => item.qty !== 0),
      }
    case 'orders':
      return { ...state, orders: trimOrders(upsert(state.orders, event.orders, (item) => item.id)) }
    case 'fills': {
      const merged = upsert(state.fills, event.fills, (item) => item.id).sort(
        (a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      )
      return { ...state, fills: merged.length > FILLS_KEEP ? merged.slice(merged.length - FILLS_KEEP) : merged }
    }
    case 'alert': {
      if (state.alerts.some((item) => item.id === event.alert.id)) return state
      const alerts = [...state.alerts, event.alert]
      return { ...state, alerts: alerts.length > ALERTS_KEEP ? alerts.slice(alerts.length - ALERTS_KEEP) : alerts }
    }
  }
}
