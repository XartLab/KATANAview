// SPDX-License-Identifier: AGPL-3.0-only
import type { AccountRiskView } from '../../execution'
import { dec } from '../../ledger/num'
import type { Account } from '../../ledger/types'
import { LIMIT_INFO, limitName, type Level, type Limit, type LimitKind, type PendingChange } from '../../risk'
import { formatAmount, formatMoneyAmount } from '../../ledger/format'
import { formatDateTime } from '../ledger-tables/ledger-view'

// 亏损限额面板的行（决策记录 0021，#338）：把 Gateway 给的一个账户的风险视图变成屏幕上的字。纯函数，不碰界面。
// 设计卡 LossLimits 的列：限额 · 使用度条 · 当前 · 触发动作 · 状态。我们只有账户级、按日的限额，所以没有周期切换、策略 / 全局两种对象。

export const ACTION_NAMES = { notify: '仅通知', reduceOnly: '只许减仓', lock: '锁定' } as const

/** 限额的写法：金额带币种，百分比带 %，笔数带「笔」；连亏阈值写上亏损阈值。 */
export function limitText(limit: Limit, account: Pick<Account, 'currency'>): string {
  const unit = LIMIT_INFO[limit.kind].unit
  const base =
    unit === 'money'
      ? `${formatMoneyAmount(limit.value, account.currency)} ${account.currency}`
      : unit === 'percent'
        ? `${formatAmount(limit.value)}%`
        : `${limit.value} 笔`
  return limit.kind === 'consecutiveLosses' && limit.lossThreshold !== null && dec(limit.lossThreshold).gt(0)
    ? `${base}（亏 ≥ ${formatMoneyAmount(limit.lossThreshold, account.currency)} ${account.currency} 才算一次）`
    : base
}

/** 当前值的写法；money 与敞口是用最新价算的，标「估算」（portfolio.md §1）。 */
export function currentText(kind: LimitKind, current: string, account: Pick<Account, 'currency'>): string {
  const unit = LIMIT_INFO[kind].unit
  if (unit === 'money') return `${formatMoneyAmount(current, account.currency)} ${account.currency}`
  if (unit === 'percent') return `${dec(current).decimalPlaces(1).toFormat()}%`
  return `${current} 笔`
}

/** 用最新价算出来的（含浮动盈亏、市值）要标「估算」；连亏、笔数只数已经成交的，不是估算。 */
export const isEstimate = (kind: LimitKind): boolean =>
  kind === 'dailyLoss' || kind === 'dailyProfit' || kind === 'grossExposure' || kind === 'topConcentration'

export type LimitRow = {
  key: string
  limit: Limit
  name: string
  limitText: string
  /** 当前值的字；算不出（不适用）是 null。 */
  current: string | null
  estimate: boolean
  /** 0 到 1 以上的使用度；条最多画满。不适用是 null。 */
  usage: number | null
  level: Level
  actionText: string
  stateText: string
  /** 现在这条限额有没有把账户锁住。 */
  locked: boolean
  pending: PendingChange | null
  note: string | null
}

const hhmm = (time: number): string => formatDateTime(time).slice(11, 16)

export function limitRows(view: AccountRiskView, account: Account): LimitRow[] {
  return view.limits
    .map((limit): LimitRow => {
      const status = view.evaluation.statuses.find((item) => item.limit.kind === limit.kind)
      const key = `${limit.kind}@${limit.accountId}`
      const info = LIMIT_INFO[limit.kind]
      const level = status?.level ?? 'ok'
      const lockedBy = view.lock !== null && view.lock.kind === limit.kind
      let stateText: string
      if (status && !status.applicable) stateText = status.note ?? '不适用'
      else if (level === 'breached') {
        if (info.type === 'state')
          stateText = lockedBy
            ? `已触发 ${hhmm(view.lock!.since)} · ${view.lock!.mode === 'lock' ? '已锁定' : '只许减仓'}`
            : limit.action === 'notify'
              ? '已越限 · 已提示'
              : '已越限'
        else stateText = limit.action === 'notify' ? '已超限 · 仅提示' : '已超限 · 会加仓的单被拒'
      } else if (level === 'near') stateText = '接近'
      else stateText = '正常'
      const pending = view.pending.find((item) => item.key === key) ?? null
      return {
        key,
        limit,
        name: limitName(limit.kind),
        limitText: limitText(limit, account),
        current: status?.current != null ? currentText(limit.kind, status.current, account) : null,
        estimate: isEstimate(limit.kind),
        usage: status?.usage ?? null,
        level,
        actionText: ACTION_NAMES[limit.action],
        stateText,
        locked: lockedBy,
        pending,
        note: status?.note ?? null,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
}

/** 待生效的放宽写成一句：「拟放宽至 X」「拟删除」。 */
export function pendingText(item: PendingChange, account: Pick<Account, 'currency'>): string {
  return item.proposed === null
    ? '拟删除这条限额'
    : `拟放宽至 ${limitText(item.proposed, account)} · ${ACTION_NAMES[item.proposed.action]}`
}

/** 毫秒 → 「23:41:07」（冷却最长 24 小时，所以小时数最多 24）。 */
export function countdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}

export type AccountSummary = {
  breached: number
  near: number
  count: number
}

export function summarize(rows: readonly LimitRow[]): AccountSummary {
  return {
    count: rows.length,
    breached: rows.filter((row) => row.level === 'breached').length,
    near: rows.filter((row) => row.level === 'near').length,
  }
}

/**
 * 账户的锁的一句话（标题行用）；没锁是 null。当前值读的是这一次评估（跟限额表里同一行同一个数），不用锁住那一刻存下的字：
 * 存的字最多晚一个检查周期，两处就会差几分钱。评估里找不到这条限额才退回存下的字。
 */
export function lockText(view: AccountRiskView, account: Pick<Account, 'currency'>): string | null {
  const { lock } = view
  if (!lock) return null
  const status = view.evaluation.statuses.find((item) => item.limit.kind === lock.kind)
  const text =
    status && status.current !== null
      ? `${limitName(lock.kind)} ${limitText(status.limit, account)} 已越限，当前 ${currentText(lock.kind, status.current, account)}${isEstimate(lock.kind) ? '（估算）' : ''}`
      : lock.reason
  return `${ACTION_NAMES[lock.mode]} · ${text}`
}

/** 底行的锁：「只许减仓 · 日亏限额越限」，不带数（数在格子里，只有一处）。 */
export const lockBrief = (lock: NonNullable<AccountRiskView['lock']>): string =>
  `${LOCK_STATE[lock.mode]} · ${limitName(lock.kind)}越限`
const LOCK_STATE = { reduceOnly: '只许减仓', lock: '已锁定' } as const

/** 今天的盈亏一行字（还没设限额的账户也看得到：日亏限额拿它比）。 */
export function todayText(view: AccountRiskView, account: Pick<Account, 'currency'>): string {
  const { pnl, tradeCount } = view.evaluation
  const base = `今日 ${formatMoneyAmount(pnl.total.toFixed(), account.currency)} ${account.currency}（估算）· 开仓 ${tradeCount} 笔`
  const notes = [
    pnl.missingPrices > 0 ? `${pnl.missingPrices} 个新仓缺行情，浮动没算` : null,
    pnl.otherCurrency > 0 ? `${pnl.otherCurrency} 项不是 ${account.currency}，没算（没有汇率）` : null,
  ].filter((note) => note !== null)
  return notes.length > 0 ? `${base} · ${notes.join('；')}` : base
}

export const ENFORCE_TEXT = '仅提示 · 拦不住下单'
export const ENFORCE_TIP =
  '这个账户的单不是在这里下的（手工、导入的账户只记已经发生的成交），限额只能显示使用度，拦不住下单'
