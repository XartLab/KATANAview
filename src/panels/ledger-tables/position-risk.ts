// SPDX-License-Identifier: AGPL-3.0-only
// 一份仓位的强平价、强平距离、占用保证金、杠杆、保证金率（#3255 同一轮）：账户页、仓位簿、图上仓位线的悬停、运行中心都从这里取数与文字。
// 界面不算强平价，也不算距离：模拟盘和回放账户读服务推来的保证金快照（margin.watch，网关按整个账户算），交易所账户读台账里交易所报的数（account.venue.positions[].risk，距离由服务按同一条回报里的标记价算好）。
// 列的排法照 OKX 永续持仓栏：标记价 → 强平价 →（我们加的强平距离）→ 浮盈 → 保证金 → 维持保证金率。
import type {
  AccountMarginView,
  AccountPositionMargin,
  LiquidationLevelName,
  MarginEstimate,
} from '@katanaview/market/wire/trading'
import {
  dec,
  formatMoneyAmount,
  formatPrice,
  type Account,
  type AccountSummary,
  type InstrumentKind,
  type Leg,
} from '@katanaview/ledger'
import { t } from '@lingui/core/macro'
import { formatTimeOrDateTime } from '../../time/format'

/** 有保证金快照（margin.watch）的账户：本机的模拟、回放账户，且记过资金；交易所账户读交易所报的。 */
export function marginAccountId(account?: Account, summary?: AccountSummary) {
  if (!account || account.venue) return null
  // 网关创建、恢复回放账户时用 external 绑定回放会话，资金仍在本机。
  if (account.external && !(account.source === 'replay' && account.external.provider === 'replay')) return null
  if (account.source !== 'paper' && account.source !== 'replay' && account.source !== 'sim') return null
  if (account.source === 'replay' && typeof account.replay?.cash !== 'string') return null
  return summary?.cashflows.some((flow) => flow.currency === account.currency) ? account.id : null
}

/** 强平价为什么没有。 */
type Missing =
  | 'spot'
  | 'never'
  | 'reached'
  | 'noPrice'
  | 'noFunds'
  | 'reading'
  | 'venue'
  | 'venueEstimate'
  | 'engine'
  | 'account'
  | 'flat'
  | 'stale'

export type PositionRisk = {
  long: boolean
  /** 本机撮合的账户（模拟、回放）：到了强平线本机真的会强平，要写明按哪种价。 */
  paper: boolean
  currency: string
  pricePlaces: number | null
  mode: 'cross' | 'isolated' | null
  liquidationPrice: string | null
  why: Missing | null
  /** 离强平价还有百分之几，服务算好的；到了或过了是 0；没有强平价是 null。 */
  percent: number | null
  /** 差多少钱（正数）。 */
  gap: string | null
  level: LiquidationLevelName
  /** 距离按哪个价算的。 */
  mark: string | null
  markSource: 'mark' | 'last' | null
  /** 行情断开：价停在哪一刻；还在走是 null。 */
  stoppedAt: number | null
  margin: string | null
  leverage: string | null
  /** 维持保证金率，1 是 100%，跌到 1 开始强平。 */
  ratio: string | null
  /** 全仓时同账户还有几个别的全仓仓位；大于 0 要写「其他仓位价格不变时」。交易所报的不知道，是 0。 */
  peers: number
}

type PositionOf = {
  account: Account | undefined
  instrument: string
  /** 品种种类；不知道当成合约。 */
  kind: InstrumentKind | undefined
  leg: Leg
  mode?: 'cross' | 'isolated'
  /** 有符号数量。 */
  qty: string
  pricePlaces: number | null
  /** 模拟、回放账户的保证金快照；还没收到是 undefined。 */
  margin?: AccountMarginView | null
}

const EMPTY: PositionRisk = {
  long: true,
  paper: false,
  currency: '',
  pricePlaces: null,
  mode: null,
  liquidationPrice: null,
  why: null,
  percent: null,
  gap: null,
  level: 'none',
  mark: null,
  markSource: null,
  stoppedAt: null,
  margin: null,
  leverage: null,
  ratio: null,
  peers: 0,
}
/** 策略引擎的仓位：引擎的快照没有强平价和保证金（wire/engine.ts 的 positions），照实写没报。 */
export const ENGINE_RISK: PositionRisk = { ...EMPTY, why: 'engine' }

/** 几个停住的时刻里最早的；都在走是 null。 */
export const earliest = (list: readonly (number | null)[]): number | null => {
  const stops = list.flatMap((at) => at ?? [])
  return stops.length === 0 ? null : Math.min(...stops)
}

/** 服务快照里的一行，照写。全仓跟别的仓位的价有关：任何一个停了都算停。 */
const fromRow = (base: PositionRisk, row: AccountPositionMargin, view: AccountMarginView): PositionRisk => {
  const stoppedAt = row.priceStoppedAt ?? (row.mode === 'cross' ? (view.priceStoppedAt ?? null) : null)
  // 空单要涨超过 10 倍才到强平线的，写「不会触发」：账户资金远大于仓位时算出来的价（几十亿）没有参考意义。
  const far = row.distancePercent !== null && Number(row.distancePercent) > 999
  const price = far ? null : row.liquidationPrice
  const reason = far ? 'never' : (row.liquidationReason ?? 'noPrice')
  return {
    ...base,
    mode: row.mode,
    liquidationPrice: price,
    // 行情断了不下「不会触发」的结论
    why: price !== null ? null : stoppedAt !== null && reason === 'never' ? 'stale' : reason,
    percent: far || row.distancePercent === null ? null : Number(row.distancePercent),
    gap: far ? null : row.distanceGap,
    level: row.level,
    mark: row.mark,
    markSource: row.markSource,
    stoppedAt,
    margin: row.initialMargin,
    leverage: String(row.leverage),
    ratio: row.marginRatio,
    peers: row.mode === 'cross' ? row.crossPeers : 0,
  }
}

/** 下单前的预估（margin.estimate 的 after）：成交以后这个品种的那一行，跟仓位表同一套字。 */
export function estimateLiquidation(
  estimate: Pick<MarginEstimate, 'after'>,
  instrument: string,
  pricePlaces: number | null,
): PositionRisk {
  const base = { ...EMPTY, pricePlaces }
  if (estimate.after === null) return { ...base, why: 'venueEstimate' }
  if (estimate.after.priceStoppedAt !== null) return { ...base, why: 'stale', stoppedAt: estimate.after.priceStoppedAt }
  const row = estimate.after.positions.find((item) => item.ref === instrument)
  return row ? fromRow({ ...base, long: dec(row.qty).isPositive() }, row, estimate.after) : { ...base, why: 'flat' }
}

export function positionRisk(at: PositionOf): PositionRisk {
  const base: PositionRisk = {
    ...EMPTY,
    long: dec(at.qty).isPositive(),
    paper: !at.account?.venue && !!at.account && at.account.source !== 'live',
    currency: at.account?.currency ?? '',
    pricePlaces: at.pricePlaces,
    mode: at.mode ?? null,
  }
  if (at.kind === 'spot' || at.kind === 'stock' || at.account?.paper?.market === 'ashare')
    return { ...base, why: 'spot' }
  if (at.account?.external?.provider === 'engine') return { ...base, ...ENGINE_RISK }
  if (at.account?.venue) {
    const reported = at.account.venue.positions?.find(
      (row) =>
        row.instrument === at.instrument && row.leg === at.leg && (at.mode === undefined || row.mode === at.mode),
    )
    const risk = reported?.risk
    return {
      ...base,
      mode: reported?.mode ?? base.mode,
      liquidationPrice: risk?.liquidationPrice ?? null,
      why: risk?.liquidationPrice ? null : risk?.level === 'reached' ? 'reached' : 'venue',
      percent: risk?.distancePercent == null ? null : Number(risk.distancePercent),
      gap: risk?.distanceGap ?? null,
      level: risk?.level ?? 'none',
      mark: risk?.mark ?? null,
      markSource: risk?.mark == null ? null : 'mark',
      margin: risk?.margin ?? null,
      leverage: risk?.leverage ?? null,
      ratio: risk?.marginRatio ?? null,
      stoppedAt: at.account.venue.link === 'disconnected' ? at.account.venue.linkAt : null,
    }
  }
  if (at.account && !['paper', 'replay', 'sim'].includes(at.account.source)) return { ...base, why: 'account' }
  if (at.margin === undefined) return { ...base, why: 'reading' }
  const row = at.margin?.positions.find((item) => item.ref === at.instrument)
  // 快照算的还是上一笔仓位（刚反手、刚加减仓）：强平价不是手上这一笔的
  if (row && row.qty !== at.qty) return { ...base, why: 'reading' }
  return row ? fromRow(base, row, at.margin!) : { ...base, why: at.margin ? 'account' : 'noFunds' }
}

/** 几份仓位里离强平最近的一份；一份有强平价的都没有时取第一份（写它的原因）。 */
export function nearestRisk(list: readonly (PositionRisk | null)[]): PositionRisk | null {
  const known = list.filter((risk) => risk !== null)
  return known.reduce<PositionRisk | null>(
    (best, risk) => (best === null || (risk.percent ?? Infinity) < (best.percent ?? Infinity) ? risk : best),
    null,
  )
}

// ---- 文字：一处写，四个地方用 ----

export function modeText(mode: 'cross' | 'isolated'): string {
  return mode === 'cross' ? t`全仓` : t`逐仓`
}

/** 强平价格里写的字：有价写价，没有写短原因，不写「—」。 */
export function liquidationText(risk: PositionRisk): string {
  if (risk.liquidationPrice !== null) return formatPrice(risk.liquidationPrice, risk.pricePlaces)
  switch (risk.why) {
    case 'spot':
      return t`不适用`
    case 'never':
      return t`不会触发`
    case 'reached':
      return t`已到强平线`
    case 'venueEstimate':
      return t`由交易所算`
    case 'noPrice':
      return t`缺现价`
    case 'noFunds':
      return t`没记资金`
    case 'venue':
      return t`交易所没返回`
    case 'engine':
      return t`引擎没报`
    case 'account':
      return t`没有读数`
    case 'flat':
      return t`成交后空仓`
    case 'stale':
      return t`行情断了，算不准`
    default:
      return t`读取中`
  }
}

/** 行情断开时写价停在什么时候（不是今天的带日期）；还在走是 null。 */
export const stoppedText = (at: number | null): string | null => {
  if (at === null) return null
  const time = formatTimeOrDateTime(at)
  return t`价格停在 ${time}`
}

/** 强平价的说明（悬停）：怎么来的、按什么前提、没有时为什么。 */
export function liquidationHint(risk: PositionRisk): string {
  switch (risk.why) {
    case 'spot':
      return t`现货和股票用自己的钱全额买，没有强平`
    case 'never':
      if (!risk.long)
        return risk.peers > 0
          ? t`按现在的资金，其他仓位价格不变时，价格涨 10 倍也够维持保证金`
          : t`按现在的资金，价格涨 10 倍也够维持保证金`
      return risk.peers > 0
        ? t`按现在的资金，其他仓位价格不变时，这个价格跌到 0 也够维持保证金`
        : t`按现在的资金，价格跌到 0 也够维持保证金`
    case 'venueEstimate':
      return t`交易所账户的强平价由交易所算，成交后看仓位表`
    case 'noPrice':
      return t`有仓位还没有最新价，强平价算不出；行情到了就有`
    case 'noFunds':
      return t`这个账户没记过资金，强平价算不出；先记一笔入金`
    case 'venue':
      return t`强平价只用交易所给的数，这份仓位交易所没返回（离强平很远时常这样），不自己算`
    case 'engine':
      return t`引擎没报强平价和保证金，到交易所看`
    case 'account':
      return t`这个账户没有保证金读数`
    case 'flat':
      return t`这张单把仓位平光了`
    case 'stale':
      return [stoppedText(risk.stoppedAt), t`行情回来以后再算`].filter(Boolean).join(t`；`)
    case 'reading':
      return t`正在向服务读保证金`
  }
  const parts = [
    risk.mode === 'isolated'
      ? t`逐仓：只赔这份保证金`
      : !risk.paper
        ? t`全仓：按整个账户的钱算`
        : risk.peers > 0
          ? t`全仓：扣除逐仓保证金，其他 ${risk.peers} 个仓位价格不变时`
          : t`全仓：扣除逐仓保证金`,
    t`维持保证金率跌到 100% 就到强平线`,
  ]
  const stopped = stoppedText(risk.stoppedAt)
  if (stopped) parts.unshift(stopped)
  if (risk.level === 'reached') parts.unshift(t`权益已经不够维持保证金`)
  if (risk.mark !== null) {
    const mark = formatPrice(risk.mark, risk.pricePlaces)
    parts.push(risk.markSource === 'mark' ? t`距离按标记价 ${mark} 算` : t`距离按最新价 ${mark} 算（行情没给标记价）`)
  }
  return parts.join(t`；`)
}

/** 现价那一格用的是哪种价；不知道就不写。 */
export const markHint = (risk: PositionRisk): string | undefined =>
  risk.markSource === null
    ? undefined
    : risk.markSource === 'mark'
      ? t`标记价，浮动盈亏和强平距离都按它算`
      : t`最新价（行情没给标记价），浮动盈亏和强平距离都按它算`

/** 到强平还有多远：「8.21% · 5,254.3」；超过 999% 只写大于号，价差照写在悬停里。 */
export function distanceText(risk: PositionRisk): string {
  if (risk.level === 'reached') return t`已到强平线`
  if (risk.percent === null || risk.gap === null)
    return risk.why === 'spot' || risk.why === 'never' ? liquidationText(risk) : '—'
  if (risk.percent > 999) return '>999%'
  return `${risk.percent.toFixed(2)}% · ${formatPrice(risk.gap, risk.pricePlaces)}`
}

/** 近的时候前面加写的字；不近、或已经到了（距离那格自己写「已到强平线」）是 null。 */
export function riskWord(level: LiquidationLevelName): string | null {
  return level === 'danger' ? t`极近强平` : level === 'warn' ? t`接近强平` : null
}

/** 合计行：几份已经到强平线、几份接近。 */
export function riskTotals(levels: readonly LiquidationLevelName[]): { reached: number; near: number } {
  const reached = levels.filter((level) => level === 'reached').length
  return { reached, near: levels.filter((level) => level !== 'none').length - reached }
}

/** 占用保证金：金额、模式、杠杆。 */
export function marginText(risk: PositionRisk): string {
  if (risk.why === 'spot') return t`不适用`
  if (risk.margin === null) return risk.why === 'never' || risk.why === null ? '—' : liquidationText(risk)
  return formatMoneyAmount(risk.margin, risk.currency)
}
export function leverageText(risk: PositionRisk): string {
  return [risk.mode ? modeText(risk.mode) : '', risk.leverage ? `${risk.leverage}x` : ''].filter(Boolean).join(' ')
}

/** 维持保证金率写成百分比；一万倍以上只写大于号。 */
export function ratioText(risk: PositionRisk): string {
  if (risk.why === 'spot') return t`不适用`
  if (risk.ratio === null) return '—'
  const percent = dec(risk.ratio).times(100)
  return percent.gt(9999) ? '>9,999%' : `${percent.toFixed(percent.lt(1000) ? 1 : 0)}%`
}
export const ratioHint = (risk: PositionRisk): string =>
  risk.why === 'spot'
    ? liquidationHint(risk)
    : risk.mode === 'isolated'
      ? t`维持保证金率 = 这份保证金加浮盈 ÷ 维持保证金；越高越安全，100% 到强平线`
      : t`维持保证金率 = 账户权益 ÷ 维持保证金（全仓仓位共用一个数）；越高越安全，100% 到强平线`

/** 强平距离的说明：近了补一句本机模拟盘到线会真的平掉，按标记价还是最新价也写清楚。 */
export const distanceHint = (risk: PositionRisk): string =>
  risk.level !== 'none' && risk.paper
    ? [
        liquidationHint(risk),
        risk.markSource === 'last'
          ? t`模拟盘到强平线会自动强平，这个品种没有标记价，按最新价判断`
          : t`模拟盘到强平线会自动强平，按标记价判断`,
      ].join(t`；`)
    : liquidationHint(risk)
