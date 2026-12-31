// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { limitUpRuleSchema, limitUpSettingsSchema } from './limit-up.ts'
import type { Message, Text } from './message.ts'

// 线路协议里交易这一族的 op 与流（决策记录 0029 第 3 节）：参数的校验、谁能调（角色）、结果的形状。
// 同 protocol.ts 的规矩：前端与本机服务共用，只有类型、校验和纯函数，不碰 Node 与 DOM，导入一律带 .ts。
// 网关、风控、场所都在服务里（@katanaview/execution，前端的依赖图里没有它），这里只有「意图」和「数据」：
// 线上没有任何可调用的场所对象。价格、数量、金额一律是十进制字符串（同台账，决策记录 0014），时间是 UTC 毫秒。
//
// 角色由服务按凭据判断（连接建起时就定了，不看请求里自称的身份）：
// - ui：外壳或开发服务器交给界面的运行 token，下面表里的全部 op。
// - agent：服务另发的 Agent 凭据（这一票没有对外发凭据的入口，只有测试车道造得出），只能 order.check 与 pending.submit。
// 一个 op 只有一个角色集合，查表执行（TRADING_OPS），不在处理函数里临场判断；agent 角色没有任何会直接让场所发单的 op。

export const ROLES = ['ui', 'agent'] as const
export type Role = (typeof ROLES)[number]

const UI: readonly Role[] = ['ui']
const BOTH: readonly Role[] = ['ui', 'agent']

/** 请求被拒是业务结果（作为 data 里的 { ok: false, code, message } 返回），代码沿用台账 / 网关的 RejectCode。 */
export const REJECT_CODES = [
  'locked',
  'actor',
  'account',
  'venue',
  'ended',
  'invalid',
  'position',
  'unknown',
  'ledger',
  'risk',
  'margin',
  'instance',
  'budget',
] as const
export type RejectCode = (typeof REJECT_CODES)[number]

/** 报价中的数量按基础资产，价格、成本和额度按报价资产。只有服务端能兑现报价号。 */
export type PaperTransferEvent = {
  reconciliation?: 'short' | 'cleared'
  received?: string
  reviewId?: string
  fromVersion?: number
  toVersion?: number
  id: string
  amount: string
  time: number
  phase: 'pending' | 'settled' | 'reversed'
  fromBalance: string
  toBalance: string
  transit: string
  entries: string[]
}
export type PaperTransferResult =
  | { ok: true; records: PaperTransferEvent[]; checked?: { id: string; available: string }; duplicate?: boolean }
  | Rejected

export type PaperRouteLeg = {
  account: string
  instrument: string
  price: string
  qty: string
  fee: string
}
export type PaperRouteEvent = {
  seq: number
  kind: 'submit' | 'fill' | 'cancel' | 'reject'
  account: string
  attempt: string
  qty: string
  orders?: string[]
}
export type PaperRouteProgress = {
  parent: string
  target: string
  filled: string
  remaining: string
  state: 'working' | 'retry' | 'closed'
  events: PaperRouteEvent[]
  duplicates: number
  reordered: number
}
export type PaperRouteQuote = {
  progress?: PaperRouteProgress
  id: string
  time: number
  expires: number
  side: 'buy' | 'sell'
  base: string
  quote: string
  qty: string
  unfilled: string
  total: string
  fees: string
  average: string
  legs: PaperRouteLeg[]
  solver?: 'exact' | 'bounded'
  blocked?: 'partial' | 'minimum'
  comparison?: { account: string; saving: string }
  conversion?: {
    base: string
    qty: string
    spent: string
    fees: string
    remainder: string
    legs: PaperRouteLeg[]
    balances?: { account: string; proceeds: string; spent: string; remainder: string; qty: string }[]
    // 同一换出量下的两段结果。空账户表示首段跨场所分配。
    paths?: {
      account: string | null
      proceeds: string
      qty: string | null
      remainder: string | null
      selected: boolean
    }[]
  }
  venues: {
    account: string
    instrument: string
    bid: string | null
    ask: string | null
    available: string
    routed: string
    feeRate: string
    credit: string | null
    turnover: string
    source?: string
    observedAt?: number
    stale?: boolean
    unit?: string
    reserved?: string
    reservedCredit?: string
    alone: { qty: string; average: string | null; depth?: PaperRouteLeg[] }
  }[]
}
export type PaperRouteResult = { ok: true; quote: PaperRouteQuote } | Rejected

export type TradingResult =
  | {
      ok: true
      message?: Message
      id?: string
      ids?: string[]
      route?: { settled?: PaperRouteQuote; next?: PaperRouteQuote; progress?: PaperRouteProgress }
      /** 单已经发到交易所，本机存储没记下来：message 要给人看。 */
      unrecorded?: true
      /** 平仓单发出去了，还有挂单没撤掉或没读到：message 要给人看。 */
      leftover?: true
    }
  | {
      ok: false
      code: RejectCode
      message: Message
      /** 没有发单：先让人照这里的数重新确认，再带着它发一次。 */
      ask?: CloseAsk
    }

/** OKX 的一份仓位，身份是 品种 + 全仓还是逐仓 + 方向腿；qty 带符号（多正空负）。 */
export type HeldBook = {
  mode: 'cross' | 'isolated'
  leg: 'net' | 'long' | 'short'
  qty: string
  /** qty 是张数：合约面值没读到。 */
  contracts?: true
  /** 全平、反手会撤掉的挂单：这一份的全部；部分平仓不撤。 */
  orders: CloseOrder[]
  /** OKX 的挂单没读全：可能还有没列出来的。 */
  unread?: true
}
/** 平仓要撤的一张挂单。 */
export type CloseOrder = {
  /** 交易所的委托号或算法单号；不经 OKX 的账户是台账的编号。 */
  id: string
  instrument: string
  side: 'buy' | 'sell'
  type: 'market' | 'limit' | 'stop'
  /** 还没成交的。 */
  qty: string
  /** 止盈止损是触发价。 */
  price: string | null
  /** 止盈和止损是同一张单（二选一）时的止盈触发价，price 是止损的。 */
  takeProfit?: string
  /** 不是在这里挂的。 */
  outside?: true
  contracts?: true
}
/** 平仓、反手以前给人看的：books 是 OKX 的几份仓位；别的账户只有 orders。都没有就是没读到。 */
export type ClosePreview = {
  accountId: string
  instrument: string
  books?: HeldBook[]
  orders?: CloseOrder[]
}
/** 要平（反手）的一份：seen 是人看到的数量、orders 是人看到要撤的挂单，跟交易所此刻的不一样就不发；qty 是只平其中多少，不给是全平。 */
export type CloseBook = z.infer<typeof closeBook>
/** 现货要卖多少由人定。booked、available、orders 是人看到的（同 CloseAsk），任一变了就不发；cancel 是先撤掉 orders 再卖。 */
export type SpotSale = z.infer<typeof spotSale>
export type CloseAsk =
  | { kind: 'books'; books: HeldBook[] }
  | {
      kind: 'spot'
      ccy: string
      booked: string
      available: string
      /** available 里现在被挂着的卖单占着的：不撤它们就卖不到。 */
      tied: string
      /** 这个币种挂着的卖单，哪里挂的都算。 */
      orders: CloseOrder[]
      /** OKX 的挂单没读全。 */
      unread?: true
      /** 成交核全了；只影响一句说明，不影响要卖多少。 */
      sure: boolean
    }

/** 风险限额命令的结果：生效方式（立即 / 放宽进待生效 / 待生效被取消）或被拒的原因（比 RejectCode 多了确认、冷却、过期、没变化这几种）。 */
export type RiskResult =
  | { ok: true; effect: 'applied' | 'pending' | 'removed'; message: Message; pending?: RiskPendingChange }
  | { ok: false; code: RejectCode | 'confirm' | 'cooldown' | 'expired' | 'nochange'; message: Message }

export type Rejected = Extract<TradingResult, { ok: false }>

/** 急停结果清单里的一张单、一个仓位（数字照台账是十进制字符串）。 */
export type EstopOrder = {
  account: string
  id: string
  instrument: string
  side: string
  type: string
  /** 委托量与已成交量：撤掉的是两者的差。 */
  qty: string
  filledQty: string
  price: string | null
  /** 全部撤完后重新查到的台账状态（working / partial / filled / canceled / rejected / expired）。 */
  state: string
  /** qty、filledQty 是张数：合约面值没读到，换不成币。 */
  contracts?: true
  /** 合约单押在哪种保证金下；交易所报的才有。 */
  marginMode?: 'cross' | 'isolated'
  /** 撤掉的这张普通单跟仓位方向相反、没标只减仓：多半是拿来止盈的，撤了要让人知道。 */
  closing?: true
}
/** 急停时没能从交易所读到的：普通挂单、哪一类计划单（orders-algo-pending 的 ordType）、仓位。 */
export type ExchangeUnreadPart =
  | 'orders'
  | 'conditional,oco'
  | 'trigger'
  | 'move_order_stop'
  | 'iceberg'
  | 'smart_iceberg'
  | 'twap'
  | 'chase'
  | 'positions'
  /** 币安：现货和合约分两边挂，合约的条件单又是另一份。 */
  | 'spot_orders'
  | 'perp_orders'
  | 'perp_algos'
export type EstopPosition = {
  account: string
  instrument: string
  leg: string
  qty: string
  avgPrice: string | null
  /** 同一个合约的全仓、逐仓是两份仓位；交易所报的才有。 */
  marginMode?: 'cross' | 'isolated'
  /** 同 EstopOrder。 */
  contracts?: true
}
export type EstopResult =
  | {
      ok: true
      /** 这次急停的编号（请求里的 cid 原样带回）：清单、引擎回执按它对，不按时间猜。 */
      id: string
      /** 急停执行的时刻（服务时钟）。 */
      at: number
      /** 之前就锁着（这次没有新锁）。 */
      alreadyLocked: boolean
      /** 配了外部引擎：已请它暂停实例并整台停止（停没停下在 engine.watch 的 lockStop 里，按 id 对，不在这里等）。 */
      engineRequested: boolean
      /** 已经撤掉的（成交过一部分的，看 filledQty）：OKX 账户是交易所上已经没有了，别的账户看台账。 */
      canceled: EstopOrder[]
      /** 没等撤就结束了的：已成交，或被交易所拒了（看 state）。 */
      closed: EstopOrder[]
      /** 撤单已经发给交易所、台账还没看到结果（等交易所确认，不当成撤掉了）。 */
      requested: EstopOrder[]
      /**
       * 可能护着仓位、有意留着的：止损、止盈、只减仓的单，以及判断不清的条件单。
       * reduceOnly：确认只减仓。不是的，reverse 是照这时的仓位成交后最多会反向（没有仓位时是新）开出多少，不会就不带。
       * idle：随一张没成交的入场单挂着，还没护着任何仓位，入场单撤掉它也跟着没了。
       */
      kept: (EstopOrder & { reduceOnly: boolean; reverse?: string; idle?: true })[]
      /** 撤失败了的（别的原因，例如场所拒了），带原因（我们自己写的是消息描述符，界面按语言翻）。 */
      failed: (EstopOrder & { reason: Text })[]
      /** 撤单之后还有的仓位（急停不平仓）。 */
      positions: EstopPosition[]
      /** 没能从 OKX 读到（或再读一遍确认）挂单和仓位：上面只是已知的，界面要叫人到交易所看。 */
      exchangeUnconfirmed?: true
      /** 没读到的是哪几样；exchangeUnconfirmed 时才有，账户通道没有交易接口的没有。 */
      exchangeUnread?: ExchangeUnreadPart[]
    }
  | Rejected
export type RiskProbeResult = { ok: true; status: RiskLimitStatus } | Rejected
export type MarginSettingResult = { ok: true; setting: MarginSettingView | null } | Rejected
export type MarginEstimateResult = { ok: true; estimate: MarginEstimate } | Rejected

// ---- 参数 ----

const text = (max: number) => z.string().min(1).max(max)
const decimal = text(40)
const optionalDecimal = decimal.nullable().optional()
/** 止盈止损触发价看哪种价（场所有哪几种见 venues[].triggerPxTypes）。 */
const triggerPxType = z.enum(['last', 'mark', 'index'])
/** 客户端生成的意图 id（uuid）：服务按它去重，重试得到的是第一次的结果。 */
const cid = text(64)
const account = text(128)
const instrument = text(64)

/** 有效期（#407、ATAS #843）；DAY 当日有效，at_open 次日开盘、at_close 今日收盘只有 A 股模拟盘的市价单能选（#3044），由网关校验。 */
export const TIF_NAMES = ['GTC', 'DAY', 'IOC', 'FOK', 'post_only', 'at_open', 'at_close'] as const

/** 保护单触发监控价模式（ATAS #843）：最新价、标记价、买卖一价。 */
export const PROTECTION_WATCH_MODES = ['last', 'mark', 'bid_ask'] as const
const watchMode = z.enum(PROTECTION_WATCH_MODES)
const autoStop = z
  .object({
    trailing: z
      .object({ unit: z.enum(['ticks', 'percent']), distance: decimal, step: decimal })
      .strict()
      .optional(),
    breakeven: z
      .object({ unit: z.enum(['ticks', 'percent']), after: decimal, offset: decimal })
      .strict()
      .optional(),
  })
  .strict()

export const orderRequestSchema = z
  .object({
    slice: z
      .discriminatedUnion('kind', [
        z.strictObject({
          kind: z.literal('twap'),
          szLimit: decimal,
          pxLimit: decimal,
          timeInterval: decimal,
          pxSpread: decimal.optional(),
          pxVar: decimal.optional(),
        }),
        z.strictObject({
          kind: z.literal('smart_iceberg'),
          szLimit: decimal,
          lmtOrderNumber: decimal,
          aggressiveness: z.enum(['radical', 'mid', 'conservative']),
          pxLimit: decimal.optional(),
          triggerParams: z
            .array(
              z.strictObject({
                triggerAction: z.literal('start'),
                triggerStrategy: z.enum(['instant', 'price', 'rsi']),
                triggerPx: decimal.optional(),
                triggerCond: z.enum(['cross_up', 'cross_down', 'above', 'below', 'cross']).optional(),
                timeframe: z.enum(['3m', '5m', '15m', '30m', '1H', '4H', '1D']).optional(),
                thold: decimal.optional(),
                timePeriod: z.literal('14').optional(),
              }),
            )
            .optional(),
        }),
        z.strictObject({
          kind: z.literal('chase'),
          chaseType: z.enum(['distance', 'ratio']).optional(),
          chaseVal: decimal.optional(),
          maxChaseType: z.enum(['distance', 'ratio']).optional(),
          maxChaseVal: decimal.optional(),
        }),
        z.strictObject({
          kind: z.enum(['pullback', 'close_chase']),
          offsetMode: z.enum(['ticks', 'percent', 'price']),
          offset: decimal,
        }),
      ])
      .optional(),
    account,
    venue: text(64).optional(),
    instrument,
    side: z.enum(['buy', 'sell']),
    type: z.enum(['market', 'limit', 'stop', 'stop_limit']),
    qty: decimal,
    price: optionalDecimal,
    stopPrice: optionalDecimal,
    takeProfit: optionalDecimal,
    stopLoss: optionalDecimal,
    autoStop: autoStop.optional(),
    takeProfitTrigger: triggerPxType.nullable().optional(),
    stopLossTrigger: triggerPxType.nullable().optional(),
    /** 有效期（#407）：账户绑的场所支持哪几种由网关校验；不给是 GTC。 */
    tif: z.enum(TIF_NAMES).optional(),
    /** 只减仓：会加仓或开出反向仓位的由网关拒。 */
    reduceOnly: z.boolean().optional(),
    /** 任意委托互撤组编号（ATAS #843 OCO）。 */
    ocoGroupId: text(64).nullable().optional(),
    /** 触发即平仓（ATAS #843 Close-on-Trigger）。 */
    closeOnTrigger: z.boolean().optional(),
    comment: z.string().max(400).optional(),
  })
  .strict()
export type OrderRequestInput = z.infer<typeof orderRequestSchema>

export const LIMIT_KIND_NAMES = [
  'dailyLoss',
  'dailyProfit',
  'consecutiveLosses',
  'maxTrades',
  'grossExposure',
  'topConcentration',
] as const
export const LIMIT_ACTION_NAMES = ['notify', 'reduceOnly', 'lock'] as const

export const limitSchema = z
  .object({
    kind: z.enum(LIMIT_KIND_NAMES),
    accountId: account,
    value: decimal,
    action: z.enum(LIMIT_ACTION_NAMES),
    lossThreshold: decimal.nullable().optional(),
  })
  .strict()

/** 0021 的 RiskAction：设、改、放宽、确认、删限额；放宽进待生效，冷却后再确认。 */
export const riskActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('limit.set'), limit: limitSchema, confirmed: z.boolean() }).strict(),
  z
    .object({
      type: z.literal('limit.delete'),
      accountId: account,
      kind: z.enum(LIMIT_KIND_NAMES),
      confirmed: z.boolean(),
    })
    .strict(),
  z.object({ type: z.literal('pending.confirm'), id: text(128) }).strict(),
  z.object({ type: z.literal('pending.cancel'), id: text(128) }).strict(),
])

export type RiskActionInput = z.input<typeof riskActionSchema>

export const replayAccountInputSchema = z
  .object({
    name: text(100),
    currency: text(16),
    instrument,
    initialCash: decimal.optional(),
    commissionRate: decimal.optional(),
    commissionPerUnit: decimal.optional(),
    slippageTicks: z.number().int().min(0).max(100).optional(),
    limitTouchFills: z.boolean().optional(),
  })
  .strict()

export type ReplayAccountInput = z.input<typeof replayAccountInputSchema>

/** 现货 / 永续 × 挂单 / 吃单的佣金率（#3255）。 */
const paperFees = z
  .object({
    spot: z.object({ maker: decimal, taker: decimal }).strict(),
    perp: z.object({ maker: decimal, taker: decimal }).strict(),
  })
  .strict()

/** 开模拟盘账户（#1108）：费率不给用默认（execution 的 PAPER_DEFAULTS）。 */
export const paperAccountInputSchema = z
  .object({
    name: text(100),
    market: z.enum(['ashare', 'crypto']),
    initialCash: decimal,
    currency: text(16).optional(),
    commissionRate: decimal.optional(),
    commissionMin: decimal.optional(),
    stampRate: decimal.optional(),
    transferRate: decimal.optional(),
    /** 比例滑点，基点（#3044）；上下限由网关按 TSP 口径校验。 */
    slippageBps: decimal.optional(),
    fees: paperFees.optional(),
  })
  .strict()

export type PaperAccountInput = z.input<typeof paperAccountInputSchema>

/** 改模拟盘的费率与滑点（#3044）：给了的项替换，只影响之后的成交。 */
export const paperSettingsInputSchema = z
  .object({
    commissionRate: decimal.optional(),
    commissionMin: decimal.optional(),
    stampRate: decimal.optional(),
    transferRate: decimal.optional(),
    slippageBps: decimal.optional(),
    fees: paperFees.optional(),
  })
  .strict()

export type PaperSettingsInput = z.input<typeof paperSettingsInputSchema>

const amendPatch = z
  .object({
    qty: decimal.optional(),
    price: decimal.optional(),
    stopPrice: decimal.optional(),
    /** 止盈止损腿的触发价看哪种价（止盈止损单才能改）。 */
    triggerPxType: triggerPxType.optional(),
  })
  .strict()
const orderIds = z.array(text(200)).max(2000)
const closeBook = z
  .object({
    mode: z.enum(['cross', 'isolated']),
    leg: z.enum(['net', 'long', 'short']),
    seen: decimal,
    contracts: z.literal(true).optional(),
    orders: orderIds.optional(),
    qty: decimal.optional(),
  })
  .strict()
const spotSale = z
  .object({ qty: decimal, booked: decimal, available: decimal, orders: orderIds, cancel: z.boolean() })
  .strict()
/** ref 是账户在交易所那边的编号：本机存储读不出来时照它找到账户。 */
const closeWhat = {
  ref: text(200).optional(),
  books: z.array(closeBook).max(4).optional(),
  /** 平仓/反手时是否自动撤销同品种非保护挂单（ATAS #843）；省略或 true 为自动撤，false 为保留挂单。 */
  autoCancel: z.boolean().optional(),
}
const target = z.object({ accountId: account, instrument, ...closeWhat }).strict()
const marginChange = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('leverage'), account, instrument, leverage: z.number().int().min(1).max(1000) }).strict(),
  z.object({ kind: z.literal('mode'), account, instrument, mode: z.enum(['cross', 'isolated']) }).strict(),
])
export type MarginChangeInput = z.infer<typeof marginChange>

export type TradingOpKind = 'request' | 'stream'
type TradingOpDef = { kind: TradingOpKind; roles: readonly Role[]; params: z.ZodTypeAny }

export const TRADING_OPS = {
  // ---- 命令（请求型，一个回答加 done）----
  'order.routeQuote': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        venues: z
          .array(
            z
              .object({
                account,
                instrument,
                cap: decimal.optional(),
                lagMs: z.number().int().min(0).max(60000).optional(),
              })
              .strict(),
          )
          .min(1)
          .max(16),
        side: z.enum(['buy', 'sell']),
        qty: decimal,
        limit: decimal.optional(),
        slot: z.enum(['first', 'second']).optional(),
        convertTo: instrument.optional(),
        singleVenue: z.boolean().optional(),
        requireFull: z.boolean().optional(),
        minReceive: decimal.optional(),
      })
      .strict(),
  },
  'order.routeFill': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        cid,
        quote: cid,
        action: z.enum(['release', 'partial', 'cancel', 'reject', 'failConversion']).optional(),
      })
      .strict(),
  },
  'order.check': { kind: 'request', roles: BOTH, params: z.object({ request: orderRequestSchema }).strict() },
  'order.place': { kind: 'request', roles: UI, params: z.object({ cid, request: orderRequestSchema }).strict() },
  'order.amend': {
    kind: 'request',
    roles: UI,
    params: z.object({ cid, order: text(128), patch: amendPatch }).strict(),
  },
  'order.cancel': {
    kind: 'request',
    roles: UI,
    params: z.object({ cid, order: text(128), replacing: z.literal(true).optional() }).strict(),
  },
  'order.cancelAll': {
    kind: 'request',
    roles: UI,
    // side / kind：只撤买单或卖单、只撤限价或止损（含止损限价）单（#1732 F7）；不给是全撤
    params: z
      .object({
        cid,
        account,
        instrument: instrument.optional(),
        side: z.enum(['buy', 'sell']).optional(),
        kind: z.enum(['limit', 'stop']).optional(),
        // 只撤这几张：确认框里列出的那些
        orders: orderIds.optional(),
      })
      .strict(),
  },
  // 平仓、反手以前看一眼会撤哪几张、平多少：只读
  'position.preview': {
    kind: 'request',
    roles: UI,
    params: z.object({ targets: z.array(target).min(1).max(100) }).strict(),
  },
  'position.close': {
    kind: 'request',
    roles: UI,
    params: z.object({ cid, account, instrument, ...closeWhat, spot: spotSale.optional() }).strict(),
  },
  'position.reverse': {
    kind: 'request',
    roles: UI,
    params: z.object({ cid, account, instrument, ...closeWhat }).strict(),
  },
  'position.flatten': {
    kind: 'request',
    roles: UI,
    params: z.object({ cid, targets: z.array(target).min(1).max(100) }).strict(),
  },
  'protection.set': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        cid,
        account,
        instrument,
        takeProfit: optionalDecimal,
        stopLoss: optionalDecimal,
        autoStop: autoStop.nullable().optional(),
        takeProfitTrigger: triggerPxType.optional(),
        stopLossTrigger: triggerPxType.optional(),
        watchMode: watchMode.optional(),
        // 对照 TradingView Paper Trading 分批退出（帮助 43000772334，2026-12-22）。每档是独立的一对。
        levels: z
          .array(
            z
              .object({ qty: decimal, takeProfit: decimal.optional(), stopLoss: decimal.optional() })
              .strict()
              .refine((leg) => leg.takeProfit !== undefined || leg.stopLoss !== undefined),
          )
          .min(1)
          .max(4)
          .optional(),
        positionQty: decimal.optional(),
        expectedExits: z.array(z.object({ id: text(128), rev: z.number().int().nonnegative() }).strict()).optional(),
      })
      .strict()
      .refine((p) =>
        p.levels === undefined
          ? p.positionQty === undefined && p.expectedExits === undefined
          : p.positionQty !== undefined &&
            p.expectedExits !== undefined &&
            p.takeProfit === undefined &&
            p.stopLoss === undefined &&
            p.autoStop === undefined &&
            p.takeProfitTrigger === undefined &&
            p.stopLossTrigger === undefined,
      ),
  },
  // 挂着的入场单上挂、改、撤止盈止损（图上从委托药丸拖出 TP / SL）：给价是设置，null 撤那一边，不给不动
  'order.brackets': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        cid,
        order: text(128),
        takeProfit: optionalDecimal,
        stopLoss: optionalDecimal,
        autoStop: autoStop.nullable().optional(),
        takeProfitTrigger: triggerPxType.optional(),
        stopLossTrigger: triggerPxType.optional(),
        /** 「原生随单止盈止损」设置开着：交易所能随单挂、这张单没成交时撤了带随单止盈止损重挂。 */
        nativeAttach: z.boolean().optional(),
      })
      .strict(),
  },
  'margin.set': { kind: 'request', roles: UI, params: z.object({ cid, change: marginChange }).strict() },
  'portfolio.history': {
    kind: 'request',
    roles: UI,
    params: z.object({ account, offset: z.number().int().nonnegative() }).strict(),
  },
  'portfolio.review': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        cid,
        account,
        key: text(4096),
        previous: cid.nullable(),
        note: z.string().trim().min(1).max(200),
        reviewer: z.string().trim().min(1).max(60),
        status: z.enum(['open', 'reviewed']),
      })
      .strict(),
  },
  'account.paper.transfer': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        cid,
        from: account,
        to: account,
        currency: text(16),
        step: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('history') }).strict(),
          z.object({ kind: z.literal('check'), amount: decimal }).strict(),
          z.object({ kind: z.enum(['submit', 'reverse']), id: cid }).strict(),
          z.object({ kind: z.literal('settle'), id: cid, received: decimal.optional() }).strict(),
          z
            .object({
              kind: z.literal('review'),
              id: cid,
              received: decimal,
              reviewer: z.string().trim().min(1).max(60),
              note: z.string().trim().min(1).max(200),
            })
            .strict(),
        ]),
      })
      .strict(),
  },
  'account.paper.open': {
    kind: 'request',
    roles: UI,
    params: z.object({ cid, input: paperAccountInputSchema }).strict(),
  },
  'account.paper.reset': { kind: 'request', roles: UI, params: z.object({ cid, account }).strict() },
  'account.paper.settings': {
    kind: 'request',
    roles: UI,
    params: z.object({ cid, account, input: paperSettingsInputSchema }).strict(),
  },
  'account.replay.open': {
    kind: 'request',
    roles: UI,
    params: z.object({ cid, input: replayAccountInputSchema }).strict(),
  },
  'account.replay.resume': { kind: 'request', roles: UI, params: z.object({ cid, account }).strict() },
  'account.replay.finish': { kind: 'request', roles: UI, params: z.object({ cid, account }).strict() },
  'account.replay.delete': { kind: 'request', roles: UI, params: z.object({ cid, account }).strict() },
  // 关掉「这次回放交易结束了」的结果弹窗（状态在服务里，别的页面也跟着收起）。
  'account.replay.dismiss': { kind: 'request', roles: UI, params: z.object({ cid }).strict() },
  // 提一张待确认订单（订单或改杠杆 / 保证金模式二选一）：只入队，不碰场所；入队前先做 order.check 同样的检查。
  'pending.submit': {
    kind: 'request',
    roles: BOTH,
    params: z
      .object({
        cid,
        request: orderRequestSchema.optional(),
        margin: marginChange.optional(),
        note: z.string().max(400),
        agent: text(64),
      })
      .strict()
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 参数校验的错误原文，随 invalid_request 的 error 帧发出（同 new WireError，不翻译）
      .refine((value) => (value.request === undefined) !== (value.margin === undefined), '订单和杠杆调整二选一'),
  },
  'pending.accept': { kind: 'request', roles: UI, params: z.object({ cid, id: text(128) }).strict() },
  'pending.reject': {
    kind: 'request',
    roles: UI,
    // reason：权限被收回时批量拒绝写的原因，进待确认的 outcome；人手点拒绝不带。
    params: z.object({ cid, id: text(128), reason: text(200).optional() }).strict(),
  },
  'lock.set': { kind: 'request', roles: UI, params: z.object({ cid, locked: z.boolean() }).strict() },
  'risk.action': { kind: 'request', roles: UI, params: z.object({ cid, action: riskActionSchema }).strict() },
  'risk.reset': { kind: 'request', roles: UI, params: z.object({ cid }).strict() },
  // 急停（#1991 M1，产品稿：一键全停保留）：先锁交易（增加敞口的拒，减仓放行；外部引擎的实例暂停、整台停止，同 lock.set），
  // 再撤每个账户里会开仓、加仓的挂单（可能护着仓位的一张不撤），回答里列撤了哪些单、留着哪些单、剩下哪些仓位。只给人（ui），agent 不能急停。
  'risk.estop': { kind: 'request', roles: UI, params: z.object({ cid }).strict() },
  'risk.probe': { kind: 'request', roles: UI, params: z.object({ account, limit: limitSchema }).strict() },
  // 永续合约的杠杆、保证金模式与规则 / 下单前的保证金预估：只读，下单面板的估算块读（0029 没列，PR3 补，见 PR3 落地记录）。
  'margin.setting': { kind: 'request', roles: UI, params: z.object({ account, instrument }).strict() },
  // margin：票据里选了、还没存进账户的模式与杠杆，照它估
  'margin.estimate': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        request: orderRequestSchema,
        margin: z
          .object({ mode: z.enum(['cross', 'isolated']), leverage: z.number().int().min(1).max(1000) })
          .strict()
          .optional(),
      })
      .strict(),
  },
  // 账户的保证金读数（余额、权益、占用、可用、维持保证金）：台账面板顶上的账户条读；没有场所的账户（手工、导入）回 null。
  'ledger.annotate': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        cid,
        trade: text(128),
        note: z.string().max(500).optional(),
        playbookId: text(64).nullable().optional(),
      })
      .strict(),
  },
  // 打板（#2453）：规则选票、写草稿、人确认才下，只进本机 A 股模拟账户。全部只给界面；agent 角色一个也不能调。
  'limitup.settings': {
    kind: 'request',
    roles: UI,
    params: z.object({ cid, settings: limitUpSettingsSchema }).strict(),
  },
  'limitup.rule.save': { kind: 'request', roles: UI, params: z.object({ cid, rule: limitUpRuleSchema }).strict() },
  'limitup.rule.remove': { kind: 'request', roles: UI, params: z.object({ cid, rule: text(64) }).strict() },
  // 现在选一遍：规则关着时只列票不写单。
  'limitup.scan': { kind: 'request', roles: UI, params: z.object({ rule: text(64) }).strict() },
  // 核对：重取行情与表、重算价和量，不下单。
  'limitup.review': {
    kind: 'request',
    roles: UI,
    params: z.object({ drafts: z.array(text(64)).min(1).max(50) }).strict(),
  },
  // 确认：带核对给的一次性号与逐张人看过的版本号；服务再核对一次，有变化的不下。
  'limitup.confirm': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        cid,
        pass: text(64),
        items: z
          .array(z.object({ draft: text(64), version: z.number().int().min(1) }).strict())
          .min(1)
          .max(50),
      })
      .strict(),
  },
  'limitup.discard': {
    kind: 'request',
    roles: UI,
    params: z.object({ cid, drafts: z.array(text(64)).min(1).max(50) }).strict(),
  },
  // ---- 流（订阅型，先推一次现状再推变化；都是只读）----
  'limitup.watch': { kind: 'stream', roles: UI, params: z.object({}).strict() },
  'ledger.watch': {
    kind: 'stream',
    roles: UI,
    params: z.object({ since: z.number().int().min(0).optional() }).strict(),
  },
  'trading.watch': { kind: 'stream', roles: UI, params: z.object({}).strict() },
  'risk.watch': { kind: 'stream', roles: UI, params: z.object({}).strict() },
  'margin.watch': { kind: 'stream', roles: UI, params: z.object({ account }).strict() },
  'account.quote.watch': {
    kind: 'stream',
    roles: UI,
    params: z.object({ account, instruments: z.array(instrument).min(1).max(50) }).strict(),
  },
} as const satisfies Record<string, TradingOpDef>

export type TradingOpName = keyof typeof TRADING_OPS
export const isTradingOp = (name: string): name is TradingOpName => Object.hasOwn(TRADING_OPS, name)

export type TradingRequestOp = {
  [Op in TradingOpName]: (typeof TRADING_OPS)[Op]['kind'] extends 'request' ? Op : never
}[TradingOpName]
export type TradingStreamOp = {
  [Op in TradingOpName]: (typeof TRADING_OPS)[Op]['kind'] extends 'stream' ? Op : never
}[TradingOpName]

export type TradingOpParams<Op extends TradingOpName> = z.output<(typeof TRADING_OPS)[Op]['params']>
/** 客户端发的参数（校验前的样子，比如可以省略有默认值的项）。 */
export type TradingOpInput<Op extends TradingOpName> = z.input<(typeof TRADING_OPS)[Op]['params']>

/** 这个角色能不能调这个 op（查表）。 */
export const roleAllows = (role: Role, op: TradingOpName): boolean =>
  (TRADING_OPS[op].roles as readonly Role[]).includes(role)

// ---- 流里推的数据 ----

/** ledger.watch：服务拥有的记录（账户、品种规格、委托、成交、资金流水、批次）。首次先推全量（分块），之后按 rev 推增量；断线重订带 since。 */
export type LedgerWatchItem =
  | { type: 'reset' }
  | { type: 'record'; kind: string; record: Record<string, unknown> }
  /** 到这里，rev 及以前的都推完了（首推的全量、重订补的增量各以一个 synced 收尾）。 */
  | { type: 'synced'; rev: number }

// ---- 视图（服务算好的纯数据）----
// 形状同 @katanaview/execution 里的同名类型（那个包前端不引入，服务一侧赋值时由编译器核对兼容）。

export type LimitKindName = (typeof LIMIT_KIND_NAMES)[number]
export type LimitActionName = (typeof LIMIT_ACTION_NAMES)[number]
export type LimitLevel = 'ok' | 'near' | 'breached'

export type RiskLimit = {
  kind: LimitKindName
  accountId: string
  value: string
  action: LimitActionName
  lossThreshold: string | null
}

export type RiskLimitStatus = {
  limit: RiskLimit
  current: string | null
  usage: number | null
  level: LimitLevel
  applicable: boolean
  note: Message | null
}

export type RiskPendingChange = {
  id: string
  key: string
  accountId: string
  kind: LimitKindName
  proposed: RiskLimit | null
  createdAt: number
  confirmableAt: number
  expiresAt: number
}

export type RiskLock = {
  mode: 'reduceOnly' | 'lock'
  key: string
  kind: LimitKindName
  since: number
  day: string
  reason: string
}

export type CustodyReview = {
  id: string
  account: string
  key: string
  reviewer: string
  status: 'open' | 'reviewed'
  note: string
  updated: number
}
export type LimitRevision = { at: number; version: number; limits: RiskLimit[] }
export type PortfolioHistoryPage =
  | { ok: true; limits: LimitRevision[]; reviews: CustodyReview[]; more: boolean }
  | { ok: false }
export type RiskHistoryEntry = {
  id: string
  time: number
  accountId: string
  kind: LimitKindName
  limit: string
  current: string
  action: LimitActionName
  releasedAt: number | null
}

/** 一个账户的风控读数。界面只用 evaluation 里的 statuses（各条限额的使用度），其余的评估细节留在服务里。 */
export type RiskView = {
  accountId: string
  enforced: boolean
  limits: RiskLimit[]
  evaluation: {
    statuses: RiskLimitStatus[]
    incomplete: boolean
    /** 今天的盈亏（估算）与开仓笔数；还没设限额的账户也看得到。 */
    today: { pnl: string; tradeCount: number; missingPrices: number; otherCurrency: number }
  }
  lock: RiskLock | null
  pending: RiskPendingChange[]
  history: RiskHistoryEntry[]
  status: 'ok' | 'unreadable'
}

export type MarginModeName = 'cross' | 'isolated'

/** 待确认队列里的一项（订单或改杠杆 / 保证金模式）。 */
type PendingBase = {
  id: string
  note: string
  /** 谁提交的（Agent 的授权键 kind:name，决策记录 0018）。 */
  agent: string
  submittedAt: number
  state: 'pending' | 'accepted' | 'rejected' | 'expired'
  /** 接受后下单的结果，或拒绝 / 过期的原因。 */
  outcome: string
}
export type PendingOrder = PendingBase & { kind?: 'order'; request: OrderRequestInput }
export type PendingMarginChange = PendingBase & { kind: 'margin'; change: MarginChangeInput; request?: undefined }
export type PendingExecution = PendingOrder | PendingMarginChange

export type MaintenanceBracketView = { upTo: string | null; rate: string; cum: string }

/** 一个品种当前的杠杆、保证金模式与规则。 */
export type MarginSettingView = {
  mode: MarginModeName
  leverage: number
  custom: boolean
  maxLeverage: number
  brackets: readonly MaintenanceBracketView[]
}

/** 强平价的说明：never 价格跌到 0 也不到线；reached 权益已经不够维持保证金；noPrice 有仓位缺现价；noFunds 账户没记过资金。 */
export type LiquidationReasonName = 'never' | 'reached' | 'noPrice' | 'noFunds'

/** 离强平线多近：10% 以内 warn、5% 以内 danger、reached 已经到了。 */
export type LiquidationLevelName = 'none' | 'warn' | 'danger' | 'reached'

/** 下单前的保证金预估：服务在账户副本上真撮合一遍，after 是成交以后的整份快照。 */
export type MarginEstimate = {
  notional: string
  initialMargin: string
  fees: { currency: string; amount: string }[]
  availableBefore: string | null
  /** 交易所账户是 null：它的强平由交易所算。 */
  after: AccountMarginView | null
}

/** 账户的保证金读数；金额是账户币种的十进制串，算不出（缺最新价、没记过资金）是 null。 */
export type AccountMarginView = {
  accountId: string
  currency: string
  balance: string | null
  /** 余额加全部仓位的浮动盈亏，现货按市值算在内。 */
  equity: string | null
  /** 合约可抵押权益：当保证金用的钱 + 合约浮动盈亏；现货的浮盈只算进 equity。 */
  collateral: string | null
  /** 保证金占用率、余量（1 是 100%）与到没到强平线：都由服务给，界面只显示。余量是 null 而 reached 为真：押着的已经亏光。 */
  usage: string | null
  buffer: string | null
  reached: boolean
  /** 当保证金用的钱：余额减去花在现货上的（别的币不当保证金，照 OKX 合约模式）。 */
  marginFunds: string | null
  crossMargin: string | null
  isolatedMargin: string | null
  reserved: string | null
  available: string | null
  /** 全部仓位的维持保证金之和。 */
  maintenance: string | null
  /** 全部持仓（含现货、股票）的浮动盈亏之和：权益 = 余额 + 它。界面各处的权益、浮动盈亏都读这一份，不自己算。 */
  unrealized: string | null
  missingPrice: string[]
  fundsKnown: boolean
  /** 模拟盘买现货真能花的钱，跟下单时核资金同一个数：合约押着的、现货占着的、挂单冻结的都扣了；不是模拟盘是 null。 */
  spotAvailable: string | null
  /** 逐份仓位的强平价与保证金：账户页、仓位簿、图上的仓位线都读这一份。 */
  positions: AccountPositionMargin[]
  /** 手里的每一样（永续、现货、股票）的浮动盈亏。 */
  holdings: AccountHolding[]
  /** 行情断开、有价停住了：最早停的那一刻；都在走是 null。 */
  priceStoppedAt: number | null
}

export type AccountHolding = {
  ref: string
  /** 这一行算的是哪一笔仓位（有符号数量、均价）：跟台账对不上（刚反手、刚加减仓）时不能照抄盈亏。 */
  qty: string
  avgPrice: string | null
  /** 算浮动盈亏用的价；还没有价是 null。 */
  mark: string | null
  markSource: 'mark' | 'last' | null
  unrealized: { amount: string; currency: string } | null
  priceStoppedAt: number | null
}

export type AccountPositionMargin = {
  ref: string
  qty: string
  mark: string | null
  /** 行情断开：这份仓位的价停在哪一刻；还在走是 null。 */
  priceStoppedAt: number | null
  mode: MarginModeName
  leverage: number
  notional: string | null
  initialMargin: string | null
  maintenanceMargin: string | null
  liquidationPrice: string | null
  liquidationReason: LiquidationReasonName | null
  /** mark 是标记价还是最新价（行情里没有标记价）。 */
  markSource: 'mark' | 'last' | null
  /** 离强平价还有百分之几（"8.21"）、差多少钱；到了或过了是 0。 */
  distancePercent: string | null
  distanceGap: string | null
  level: LiquidationLevelName
  /** 能动用的权益 ÷ 维持保证金，1 就是 100%，跌到 1 到强平线（同 OKX mgnRatio）。 */
  marginRatio: string | null
  /** 同账户还有几个别的全仓仓位；大于 0 时强平价按它们价格不变算。 */
  crossPeers: number
}

/** trading.watch 里「待核实」的订单：发出去以后没收到场所的回话，不自动重发。 */
export type UnverifiedOrder = { orderId: string; accountId: string; venue: string; since: number }

export type TradingEventName = 'fill' | 'reject' | 'risk.locked' | 'replay.ended' | 'pending.added'

export type TradingState = {
  /** 服务进程的标识：重启后 seq 从头数。 */
  epoch: string
  locked: { locked: boolean; at: number | null; by: Role | null }
  pending: PendingExecution[]
  ended: { accountId: string; resumable: boolean } | null
  /**
   * 现在这一段回放对应的回放账户（没结束的）和暂停着可以接着继续的回放账户，只给账户号（记录在 ledger.watch 的镜像里）。
   * feed 是撮合用的行情现在怎么样，null 是跟得上：none 回放时刻这里没有成交数据，failed 取不到（detail 是原因），behind 逐笔还没取到回放时刻。
   */
  replay: {
    account: string | null
    paused: string[]
    feed: { state: 'loading' | 'none' | 'behind' } | { state: 'failed'; detail: string } | null
  }
  /** 风控设置读不读得出来（读不出来按锁着处理，面板据此提示重置）。 */
  risk: 'ok' | 'unreadable'
  unverified: UnverifiedOrder[]
  /** 该发给交易所、还没发出去的止盈止损，网关正在每秒重试；发出去就没有了。 */
  unsentStops: { orderId: string; instrument: string; leg: 'takeProfit' | 'stopLoss' }[]
  /** 撮合行情断着的模拟盘挂单（委托号）：恢复以前不会成交，单子还在。 */
  stalled: string[]
  /** 装配了哪些场所；amend 是能不能原地改单（false 的由界面撤了重下），tifs 是能选的有效期（回放场所只有 GTC），provider 有值的只服务那种 external.provider 的账户（QMT）。 */
  venues: {
    id: string
    source: string
    provider?: string
    amend: boolean
    tifs: (typeof TIF_NAMES)[number][]
    /** 止盈止损触发价能选哪几种价：模拟盘最新价与标记价，OKX 再加指数价。 */
    triggerPxTypes?: ('last' | 'mark' | 'index')[]
    /** false：挂单上不能后挂止盈止损（QMT）；不给是能。 */
    brackets?: false
    state: 'ready' | 'stopped'
    reason?: Message
  }[]
  /** ok：读得出来；unreadable：锁或限额或台账读不出来，按锁着处理，原因在 reasons。disabled：别的服务进程占着数据目录，这个进程不启用交易。 */
  storage: { state: 'ok' | 'unreadable' | 'disabled'; reasons: Text[] }
  version: number
}

/** trading.watch 推的元素：状态（合并时只留最新）和事件（带递增 seq，给提示音、气泡通知用，不进状态里重复读）。 */
export type TradingWatchItem =
  | { kind: 'state'; state: TradingState }
  | { kind: 'event'; seq: number; at: number; event: TradingEventName; data: Record<string, unknown> }

/** risk.watch 推的元素：一个账户的风控读数（限额、使用度、越限锁、待生效的放宽、触发历史），由服务算好。 */
export type RiskWatchItem = { account: string; view: RiskView }

/** margin.watch 推的元素：这个账户整份保证金快照，任何一个仓位的价、成交、余额变了就重推一份；没有这个账户是 null。 */
export type MarginWatchItem = { account: string; view: AccountMarginView | null }

/** account.quote.watch 推的元素：[品种, 账户自己的最新价]；回放账户只给回放到的最新价，没有是 null。 */
export type QuoteWatchItem = [instrument: string, price: string | null]

// ---- 服务一侧的接口（ChannelServer 调它；服务里的实现在 packages/service/src/trading/ops.ts）----

/** connection：同一条连接上的调用是同一个对象，只拿来比是不是同一条；没有它的调用用不了绑连接的东西（打板的一次性号）。 */
export type TradingCall = { role: Role; signal: AbortSignal; connection?: object }

export type TradingStreamCall = TradingCall & {
  /** 推一批元素（数组）。 */
  data(body: unknown): void
  /** 流出错了（之后不再推）。 */
  fail(error: unknown): void
}

export type TradingHost = {
  request(op: TradingRequestOp, params: unknown, call: TradingCall): Promise<unknown>
  stream(op: TradingStreamOp, params: unknown, call: TradingStreamCall): () => void
}
