// SPDX-License-Identifier: AGPL-3.0-only
// 风险限额的数据（决策记录 0021，#338）。限额按账户设；金额是账户币种的十进制字符串（同台账，决策记录 0014）。
// 规格：KATANAview 设计系统 components/LossLimits、RiskBoard 的 README（读自该仓库，2026-10-16）；
// 限额类型与动作照 ATAS Risk Management（help.atas.net/…/72000661102-risk-management，2026-10-16 读）。
import type { Message } from '../types.ts'

/** 第一批限额：台账已经能算的。VaR、行业集中度没有数据源，保证金台账给不出，日内回撤要日内行情历史：都先不做。 */
export type LimitKind =
  | 'dailyLoss'
  | 'dailyProfit'
  | 'consecutiveLosses'
  | 'maxTrades'
  | 'grossExposure'
  | 'topConcentration'

/** 仅通知 / 只许减仓（不许开新仓和加仓，平仓、撤单照常）/ 锁定（连改单、新单都拦，平仓与撤单照常）。 */
export type LimitAction = 'notify' | 'reduceOnly' | 'lock'

export type LimitUnit = 'money' | 'count' | 'percent'

export type LimitInfo = {
  name: Message
  unit: LimitUnit
  /** state：由成交和价格变动引起，越限就给账户下锁；pretrade：每张单按「成交后」的值判，不下锁。 */
  type: 'state' | 'pretrade'
  /** 可选的动作；事前型没有「锁定」。 */
  actions: readonly LimitAction[]
  /** 一句话口径，面板提示与文档用。 */
  basis: Message
}

export const LIMIT_KINDS: readonly LimitKind[] = [
  'dailyLoss',
  'dailyProfit',
  'consecutiveLosses',
  'maxTrades',
  'grossExposure',
  'topConcentration',
]

export const LIMIT_INFO: Record<LimitKind, LimitInfo> = {
  dailyLoss: {
    name: /*i18n*/ { id: 'execution.risk.limit.dailyLoss.name', message: '日亏限额' },
    unit: 'money',
    type: 'state',
    actions: ['notify', 'reduceOnly', 'lock'],
    basis: /*i18n*/ {
      id: 'execution.risk.limit.dailyLoss.description',
      message:
        '今日已平净盈亏（含手续费）加今日新开仓位的浮动和开仓手续费，再加台账里已有今日付出的资金费（收到的不抵亏损，逐笔分开看；OKX、币安与模拟盘目前还不自动记录）；不含隔夜仓位的浮动',
    },
  },
  dailyProfit: {
    name: /*i18n*/ { id: 'execution.risk.limit.dailyProfit.name', message: '日盈上限' },
    unit: 'money',
    type: 'state',
    actions: ['notify', 'reduceOnly', 'lock'],
    basis: /*i18n*/ {
      id: 'execution.risk.limit.dailyProfit.description',
      message:
        '今日已平净盈亏（含手续费）加今日新开仓位的浮动和开仓手续费，再加台账里已有今日资金费收付净额（OKX、币安与模拟盘目前还不自动记录）；不含隔夜仓位的浮动；盈利方向到了就不让再开新仓',
    },
  },
  consecutiveLosses: {
    name: /*i18n*/ { id: 'execution.risk.limit.consecutiveLosses.name', message: '连亏阈值' },
    unit: 'count',
    type: 'state',
    actions: ['notify', 'reduceOnly', 'lock'],
    basis: /*i18n*/ {
      id: 'execution.risk.limit.consecutiveLosses.description',
      message: '今日连续亏损的平仓笔数；亏损达到「亏损阈值」才算一次亏，小亏、盈利、平局都断开',
    },
  },
  maxTrades: {
    name: /*i18n*/ { id: 'execution.risk.limit.maxTrades.name', message: '最大笔数' },
    unit: 'count',
    type: 'pretrade',
    actions: ['notify', 'reduceOnly'],
    basis: /*i18n*/ {
      id: 'execution.risk.limit.maxTrades.description',
      message: '今日开仓成交的委托数，加上还挂着的开仓单',
    },
  },
  grossExposure: {
    name: /*i18n*/ { id: 'execution.risk.limit.grossExposure.name', message: '总名义敞口' },
    unit: 'money',
    type: 'pretrade',
    actions: ['notify', 'reduceOnly'],
    basis: /*i18n*/ {
      id: 'execution.risk.limit.grossExposure.description',
      message: '账户内各品种市值的绝对值之和（期货、永续按名义值），在途开仓单按最坏情况计入',
    },
  },
  topConcentration: {
    name: /*i18n*/ { id: 'execution.risk.limit.topConcentration.name', message: 'Top-1 集中度' },
    unit: 'percent',
    type: 'pretrade',
    actions: ['notify', 'reduceOnly'],
    basis: /*i18n*/ {
      id: 'execution.risk.limit.topConcentration.description',
      message: '最大单品种市值占总名义敞口的比例；仓位不止一个品种时才有意义',
    },
  },
}

export const limitName = (kind: LimitKind): Message => LIMIT_INFO[kind].name

export type Limit = {
  kind: LimitKind
  accountId: string
  /** 金额（账户币种）、笔数或百分比（0 到 100），十进制字符串。 */
  value: string
  action: LimitAction
  /** 只有连亏阈值用：亏损达到这个金额才算一次亏；默认 '0'（任何亏损都算）。其他类型是 null。 */
  lossThreshold: string | null
}

export const limitKey = (kind: LimitKind, accountId: string): string => `${kind}@${accountId}`
export const keyOf = (limit: Pick<Limit, 'kind' | 'accountId'>): string => limitKey(limit.kind, limit.accountId)

/** 放宽的冷却：至少 24 小时（照英国赌博委员会 RTS 12D 的「至少 24 小时」，决策记录 0021），固定，不让用户改。 */
export const COOLDOWN_MS = 24 * 3600_000
/** 待生效的放宽挂多久作废（我们自己定的，RTS 没规定）。 */
export const PENDING_TTL_MS = 7 * 24 * 3600_000
export const HISTORY_MAX = 500
/** 使用度到这条线算「接近」（LossLimits 卡：80%）。 */
export const NEAR_RATIO = 0.8

/** 放宽的限额：旧限额继续管用，到了 confirmableAt 用户再确认一次才换；expiresAt 过了作废。 */
export type PendingChange = {
  id: string
  key: string
  accountId: string
  kind: LimitKind
  /** 要换成的限额；null 是删除这条限额。 */
  proposed: Limit | null
  createdAt: number
  confirmableAt: number
  expiresAt: number
}

/** 账户被限额锁住：时间是账户的时钟（回放账户是回放时刻），day 是锁住那天的日期，换日自动解除。 */
export type AccountLock = {
  mode: 'reduceOnly' | 'lock'
  key: string
  kind: LimitKind
  since: number
  day: string
  reason: string
}

export type HistoryEntry = {
  id: string
  time: number
  accountId: string
  kind: LimitKind
  limit: string
  current: string
  action: LimitAction
  /** 解除的时刻（账户时钟）；还没解除是 null。 */
  releasedAt: number | null
}

export type RiskData = {
  limits: Limit[]
  pending: PendingChange[]
  locks: Record<string, AccountLock>
  /** 「仅通知」的限额今天已经提示过：键 → 日期。 */
  notified: Record<string, string>
  history: HistoryEntry[]
}

export const emptyRiskData = (): RiskData => ({ limits: [], pending: [], locks: {}, notified: {}, history: [] })

export type Level = 'ok' | 'near' | 'breached'
