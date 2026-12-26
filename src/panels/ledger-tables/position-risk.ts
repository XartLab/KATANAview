// SPDX-License-Identifier: AGPL-3.0-only
// 一份仓位的强平价、强平距离、占用保证金、杠杆、保证金率（#3255 同一轮）：账户页、仓位簿、图上仓位线的悬停、运行中心都从这里取数与文字。
// 界面不算强平价：模拟盘和回放账户读服务端的 margin.account（网关按整个账户算），交易所账户读交易所自己报的数（台账 account.venue.positions[].risk）。
// 列的排法照 OKX 永续持仓栏：标记价 → 强平价 →（我们加的强平距离）→ 浮盈 → 保证金 → 维持保证金率。
import { liquidationDistance, liquidationRisk, type LiquidationRisk } from '@katana-ui/react/blocks'
import type { AccountMarginView, MarginEstimate } from '@katanaview/market/wire/trading'
import {
  canon,
  dec,
  formatMoneyAmount,
  formatPrice,
  type Account,
  type AccountSummary,
  type InstrumentKind,
  type Leg,
} from '@katanaview/ledger'
import { t } from '@lingui/core/macro'

/** 离强平不到 10% 提示、不到 5% 警示：沿用 KatanaUI PositionsTable 的默认值（liquidationWarnPct = 10，警示是它的一半）。 */
export const LIQUIDATION_WARN_PCT = 10

/** 能读 margin.account 的账户：本机的模拟、回放账户，且记过资金；交易所账户读交易所报的。 */
export function marginAccountId(account?: Account, summary?: AccountSummary) {
  if (!account || account.venue) return null
  // 网关创建、恢复回放账户时用 external 绑定回放会话，资金仍在本机。
  if (account.external && !(account.source === 'replay' && account.external.provider === 'replay')) return null
  if (account.source !== 'paper' && account.source !== 'replay' && account.source !== 'sim') return null
  if (account.source === 'replay' && typeof account.replay?.cash !== 'string') return null
  return summary?.cashflows.some((flow) => flow.currency === account.currency) ? account.id : null
}

/** 强平价为什么没有。 */
type Missing = 'spot' | 'never' | 'noPrice' | 'noFunds' | 'reading' | 'venue' | 'engine' | 'account' | 'flat'

export type PositionRisk = {
  long: boolean
  /** 本机撮合的账户（模拟、回放）：到了强平价不会自动平仓，要写明。 */
  paper: boolean
  currency: string
  pricePlaces: number | null
  mode: 'cross' | 'isolated' | null
  liquidationPrice: string | null
  why: Missing | null
  /** 离强平价还有百分之几；已经过了是 0；没有强平价是 null。 */
  percent: number | null
  /** 现价与强平价的差（正数）。 */
  gap: string | null
  level: LiquidationRisk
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
  last: string | null
  pricePlaces: number | null
  /** 模拟、回放账户的 margin.account；还没读到是 undefined。 */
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
  margin: null,
  leverage: null,
  ratio: null,
  peers: 0,
}
/** 策略引擎的仓位：引擎的快照没有强平价和保证金（wire/engine.ts 的 positions），照实写没报。 */
export const ENGINE_RISK: PositionRisk = { ...EMPTY, why: 'engine' }

/** 下单前的预估（margin.estimate）写成同一套字。 */
export const estimateLiquidation = (
  estimate: Pick<MarginEstimate, 'liquidationPrice' | 'liquidationReason' | 'crossPeers'>,
  mode: 'cross' | 'isolated',
  pricePlaces: number | null,
): PositionRisk => ({
  ...EMPTY,
  mode,
  pricePlaces,
  liquidationPrice: estimate.liquidationPrice,
  why: estimate.liquidationPrice === null ? (estimate.liquidationReason ?? 'flat') : null,
  peers: mode === 'cross' ? estimate.crossPeers : 0,
})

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
    return measured(
      {
        ...base,
        mode: reported?.mode ?? base.mode,
        liquidationPrice: risk?.liquidationPrice ?? null,
        why: risk?.liquidationPrice ? null : 'venue',
        margin: risk?.margin ?? null,
        leverage: risk?.leverage ?? null,
        ratio: risk?.marginRatio ?? null,
      },
      at.last,
    )
  }
  if (at.account && !['paper', 'replay', 'sim'].includes(at.account.source)) return { ...base, why: 'account' }
  if (at.margin === undefined) return { ...base, why: 'reading' }
  const row = at.margin?.positions.find((item) => item.ref === at.instrument)
  if (!row) return { ...base, why: at.margin ? 'account' : 'noFunds' }
  return measured(
    {
      ...base,
      mode: row.mode,
      liquidationPrice: row.liquidationPrice,
      why: row.liquidationPrice === null ? (row.liquidationReason ?? 'noPrice') : null,
      margin: row.initialMargin,
      leverage: String(row.leverage),
      ratio: row.marginRatio,
      peers: row.mode === 'cross' ? row.crossPeers : 0,
    },
    at.last ?? row.mark,
  )
}

function measured(risk: PositionRisk, last: string | null): PositionRisk {
  if (risk.liquidationPrice === null || last === null) return risk
  const percent = liquidationDistance(risk.long ? 'long' : 'short', Number(last), Number(risk.liquidationPrice))
  if (percent === null) return risk
  const gap = dec(last)
    .minus(dec(risk.liquidationPrice))
    .times(risk.long ? 1 : -1)
  return {
    ...risk,
    percent: Math.max(0, percent),
    gap: canon(gap.isNegative() ? dec('0') : gap),
    level: liquidationRisk(percent, LIQUIDATION_WARN_PCT),
  }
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
    default:
      return t`读取中`
  }
}

/** 强平价的说明（悬停）：怎么来的、按什么前提、没有时为什么。 */
export function liquidationHint(risk: PositionRisk): string {
  switch (risk.why) {
    case 'spot':
      return t`现货和股票用自己的钱全额买，没有强平`
    case 'never':
      return risk.peers > 0
        ? t`按现在的资金，其他仓位价格不变时，这个价格跌到 0 也够维持保证金`
        : t`按现在的资金，价格跌到 0 也够维持保证金`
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
    case 'reading':
      return t`正在向服务读保证金`
  }
  const parts = [
    risk.mode === 'isolated'
      ? t`逐仓：只赔这份保证金`
      : risk.peers > 0
        ? t`全仓：按整个账户的钱算，其他 ${risk.peers} 个仓位价格不变时`
        : t`全仓：按整个账户的钱算`,
    t`维持保证金率跌到 100% 就到强平线`,
  ]
  return parts.join(t`；`)
}

/** 到强平还有多远：「8.21% · 5,254.3」；超过 999% 只写大于号，价差照写在悬停里。 */
export function distanceText(risk: PositionRisk): string {
  if (risk.percent === null || risk.gap === null)
    return risk.why === 'spot' || risk.why === 'never' ? liquidationText(risk) : '—'
  if (risk.percent === 0) return t`已到强平价`
  if (risk.percent > 999) return '>999%'
  return `${risk.percent.toFixed(2)}% · ${formatPrice(risk.gap, risk.pricePlaces)}`
}

/** 近的时候写出来的字；不近是 null。 */
export function riskWord(level: LiquidationRisk): string | null {
  return level === 'danger' ? t`极近强平` : level === 'warn' ? t`接近强平` : null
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

/** 强平距离的说明：近了补一句本机模拟盘不会真的强平（撮合里没有强平这一步），免得人以为会自动平掉。 */
export const distanceHint = (risk: PositionRisk): string =>
  riskWord(risk.level) && risk.paper
    ? [liquidationHint(risk), t`模拟盘到强平价不会自动平仓，只提示`].join(t`；`)
    : liquidationHint(risk)
