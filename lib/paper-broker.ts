// PAPER Broker 契约 —— PositionsOrders 面板的集中式 mock 数据源（issue #16）。
// 全程 PAPER 语义：不接真实经纪商，AI 不可执行真实交易。
// 确定性 fixture：同 seed 必产同输出（mulberry32，见 lib/market-data.ts 既有模式）。
// 持仓浮盈亏由外部驱动（订阅 kd-feed quote lane 拿到 last price 后在调用方重算），
// 本模块自身不跑 setInterval —— 铁律：面板/契约层禁止私造数据时钟。
// S1 换真源时：generatePaperBrokerFixture 的调用点换成真实经纪商 REST/WS 拉取，
// Position/Order/Fill/Account 类型形状与 subscribePaperBroker 订阅面 API 保持不变。

import { ALL_QUOTES, hashSeed, mulberry32 } from './market-data'

/* ---------- 类型 ---------- */

export type PositionSide = 'long' | 'short'

export type Position = {
  symbol: string
  name: string
  side: PositionSide
  qty: number
  avgCost: number
  /** 最新价：随 quote lane 跳动重算，初始等于 avgCost 附近的确定性值 */
  last: number
  marginUsed: number
  openedAt: string // ISO
}

export type OrderStatus = 'working' | 'filled' | 'cancelled' | 'rejected'
export type OrderSide = 'buy' | 'sell'
export type OrderType = 'limit' | 'market' | 'stop'

export type Order = {
  id: string
  symbol: string
  side: OrderSide
  type: OrderType
  qty: number
  /** market 单无限价，price 为 undefined */
  price?: number
  status: OrderStatus
  createdAt: string // ISO
}

export type Fill = {
  id: string
  orderId: string
  symbol: string
  side: OrderSide
  qty: number
  price: number
  commission: number
  filledAt: string // ISO
}

export type Account = {
  broker: string
  equity: number
  cashBalance: number
  marginUsed: number
  marginAvailable: number
  /** 当日已实现盈亏（不含持仓浮盈亏） */
  realizedPnlToday: number
  currency: string
}

export type PaperBrokerFixture = {
  positions: Position[]
  orders: Order[]
  fills: Fill[]
  account: Account
}

/* ---------- 确定性 fixture 生成（同 seed 同输出） ---------- */

const POSITION_SYMBOLS = ['AAPL', 'NVDA', 'TSLA', 'BTC-USDT', '0700.HK'] as const
const ORDER_SYMBOLS = ['MSFT', 'ETH-USDT', 'AMZN', 'SOL-USDT'] as const

function quoteName(symbol: string): string {
  return ALL_QUOTES.find((q) => q.symbol === symbol)?.name ?? symbol
}

function quoteBasePrice(symbol: string): number {
  // 与 kd-feed 的 seedBasePrice 同基准：用现价 price 而非昨收 prevClose，
  // 否则持仓成本/挂单价整体锚在昨收，跟盘面五处现价（issue #10 修的分叉）差一个隔夜跳空。
  const known = ALL_QUOTES.find((q) => q.symbol === symbol)
  if (known) return known.price
  const rand = mulberry32(hashSeed(symbol + ':paper-broker-base'))
  return 8 + rand() * 480
}

function isoOffsetMinutes(nowMs: number, minutesAgo: number): string {
  return new Date(nowMs - minutesAgo * 60_000).toISOString()
}

/**
 * 生成一份确定性 PAPER 持仓/挂单/成交/账户 fixture。
 * 同一 seed 永远产出结构与数值完全相同的结果（供 vitest 断言 + SSR/客户端首帧一致）。
 * nowMs 仅用于时间戳字段的相对偏移展示，不影响其余数值的确定性。
 */
export function generatePaperBrokerFixture(seed = 'paper-broker-default', nowMs = Date.UTC(2026, 6, 4, 9, 30)): PaperBrokerFixture {
  const rand = mulberry32(hashSeed(seed))

  // 按目标名义市值（notional）反推 qty，而非固定股数区间——避免 BTC(~$95k) 这类高价标的
  // 用和股票同量级的"10-500 股"区间时，marketValue 爆到千万级，把账户 equity/marginUsed 冲成
  // 不合理的负数（真实 bug，2026-07-04 eyeball QA 用真机 preview_eval 读账户 tab 时发现）。
  const TARGET_NOTIONAL_MIN = 3_000
  const TARGET_NOTIONAL_MAX = 18_000

  const positions: Position[] = POSITION_SYMBOLS.map((symbol, i) => {
    const base = quoteBasePrice(symbol)
    const side: PositionSide = rand() > 0.2 ? 'long' : 'short'
    const targetNotional = TARGET_NOTIONAL_MIN + rand() * (TARGET_NOTIONAL_MAX - TARGET_NOTIONAL_MIN)
    const qty = Math.max(1, +(targetNotional / base).toFixed(base >= 1000 ? 3 : base >= 10 ? 1 : 0))
    // avgCost 相对 base 有小幅确定性偏移，模拟"建仓价与当前价不同"
    const avgCost = +(base * (0.92 + rand() * 0.14)).toFixed(base >= 100 ? 2 : 4)
    return {
      symbol,
      name: quoteName(symbol),
      side,
      qty,
      avgCost,
      last: base,
      marginUsed: +(avgCost * qty * (0.1 + rand() * 0.15)).toFixed(2),
      openedAt: isoOffsetMinutes(nowMs, 60 * (24 * (i + 1) + Math.floor(rand() * 20))),
    }
  })

  const orders: Order[] = ORDER_SYMBOLS.map((symbol, i) => {
    const base = quoteBasePrice(symbol)
    const side: OrderSide = rand() > 0.5 ? 'buy' : 'sell'
    const type: OrderType = rand() > 0.66 ? 'market' : rand() > 0.33 ? 'stop' : 'limit'
    const targetNotional = TARGET_NOTIONAL_MIN + rand() * (TARGET_NOTIONAL_MAX - TARGET_NOTIONAL_MIN)
    const qty = Math.max(1, +(targetNotional / base).toFixed(base >= 1000 ? 3 : base >= 10 ? 1 : 0))
    const price = type === 'market' ? undefined : +(base * (0.97 + rand() * 0.06)).toFixed(base >= 100 ? 2 : 4)
    // 挂单池全部标 working——本片不模拟自动成交/撤单迁移（成交 tab 走独立 FILL_SYMBOLS 池）
    return {
      id: `po-${i + 1}`,
      symbol,
      side,
      type,
      qty,
      price,
      status: 'working',
      createdAt: isoOffsetMinutes(nowMs, Math.floor(rand() * 240)),
    }
  })

  const fillCount = 8
  const fills: Fill[] = Array.from({ length: fillCount }, (_, i) => {
    const symbol = POSITION_SYMBOLS[i % POSITION_SYMBOLS.length]
    const base = quoteBasePrice(symbol)
    const side: OrderSide = rand() > 0.5 ? 'buy' : 'sell'
    // 单笔成交名义值取仓位目标区间的一个零头（模拟"分批建仓"），同样按 notional 反推 qty
    const fillNotional = (TARGET_NOTIONAL_MIN + rand() * (TARGET_NOTIONAL_MAX - TARGET_NOTIONAL_MIN)) * 0.3
    const qty = Math.max(1, +(fillNotional / base).toFixed(base >= 1000 ? 3 : base >= 10 ? 1 : 0))
    const price = +(base * (0.98 + rand() * 0.04)).toFixed(base >= 100 ? 2 : 4)
    return {
      id: `pf-${i + 1}`,
      orderId: `po-hist-${i + 1}`,
      symbol,
      side,
      qty,
      price,
      commission: +(qty * price * 0.0004).toFixed(2),
      filledAt: isoOffsetMinutes(nowMs, Math.floor(rand() * 480)),
    }
  }).sort((a, b) => (a.filledAt < b.filledAt ? 1 : -1)) // 最新成交在前

  const marginUsed = positions.reduce((sum, p) => sum + p.marginUsed, 0)
  const equity = +(50_000 + rand() * 150_000).toFixed(2)
  const account: Account = {
    broker: 'PAPER Broker · 模拟盘',
    equity,
    cashBalance: +(equity - marginUsed).toFixed(2),
    marginUsed: +marginUsed.toFixed(2),
    marginAvailable: +(equity - marginUsed).toFixed(2),
    realizedPnlToday: +((rand() - 0.5) * 4000).toFixed(2),
    currency: 'USD',
  }

  return { positions, orders, fills, account }
}

/* ---------- 派生计算（纯函数，供面板 + vitest 共用） ---------- */

export type PositionWithPnl = Position & {
  pnl: number
  pnlPct: number
  marketValue: number
}

/**
 * 用最新成交价重算单个持仓的浮动盈亏。纯函数，不依赖任何全局状态——
 * 面板订阅 quote lane 拿到新 last price 后逐个 position 调用即可。
 * side='long'：涨价赚钱；side='short'：跌价赚钱。
 */
export function computePositionPnl(position: Position, lastPrice: number): PositionWithPnl {
  const last = lastPrice
  const directional = position.side === 'long' ? 1 : -1
  const pnl = (last - position.avgCost) * position.qty * directional
  const costBasis = position.avgCost * position.qty
  const pnlPct = costBasis !== 0 ? (pnl / costBasis) * 100 : 0
  return {
    ...position,
    last,
    pnl,
    pnlPct,
    marketValue: last * position.qty,
  }
}

/** 持仓集合的浮盈亏合计（纯函数） */
export function sumPositionsPnl(positions: PositionWithPnl[]): number {
  return positions.reduce((acc, p) => acc + p.pnl, 0)
}

/* ---------- 订阅面（面板消费；签名冻结，S1 换真源时实现替换，接口不变） ---------- */

export type PaperBrokerListener = (fixture: PaperBrokerFixture) => void

const fixtureCache = new Map<string, PaperBrokerFixture>()

function ensureFixture(seed: string): PaperBrokerFixture {
  let f = fixtureCache.get(seed)
  if (!f) {
    f = generatePaperBrokerFixture(seed)
    fixtureCache.set(seed, f)
  }
  return f
}

/**
 * 订阅 PAPER broker 静态快照（持仓/挂单/成交/账户结构本身不跳动——
 * 浮盈亏的跳动由面板自行订阅 kd-feed 的 quote lane 驱动，见 CONTEXT.md「kd-feed / lane」）。
 * 立即同步回调一次当前快照，返回取消订阅函数。
 * S1 换真源时：内部实现改为向经纪商网关发起订阅/轮询，回调签名与调用方式不变。
 */
export function subscribePaperBroker(seed: string, cb: PaperBrokerListener): () => void {
  const fixture = ensureFixture(seed)
  cb(fixture)
  // 本片数据结构不自行跳动（无 setInterval）；返回的取消订阅函数是空操作占位，
  // 保持接口形状与其余 kd-feed 系订阅一致，S1 换真源时在此接入真实推送/清理逻辑。
  return () => {}
}
