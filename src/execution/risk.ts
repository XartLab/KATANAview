// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { normalize, parseDec, dec } from '@katanaview/ledger'
import {
  LIMIT_KIND_NAMES,
  type LimitActionName,
  type LimitKindName,
  type LimitLevel,
  type RiskHistoryEntry,
  type RiskLimit,
  type RiskPendingChange,
} from '@katanaview/market/wire/trading'
import type { RiskView } from './client'

// 风险限额在界面这一侧的类型与文案（决策记录 0029 第 5 节、0021）：限额的检查、下锁、冷却都在服务里的风控里；
// 界面只读服务推来的读数（risk.watch），并在对话框里做三件纯展示的事——限额种类的名字与口径、填的值合不合法、改动是新增 / 收紧 / 放宽。
// 后两件和 packages/execution/src/risk 里的 checkLimit、previewChange 是同一套规则的一份拷贝（界面不能引入执行包）：
// scripts/risk-copy-parity.test.ts 把两边对同一批输入的输出逐项比，防分叉；真正生效的判断只在服务里，这里错了最多是对话框提示不准，写进去的限额服务会重新校验。

export type Limit = RiskLimit
export type LimitKind = LimitKindName
export type LimitAction = LimitActionName
export type Level = LimitLevel
export type PendingChange = RiskPendingChange
export type HistoryEntry = RiskHistoryEntry
export type AccountRiskView = RiskView

export const LIMIT_KINDS: readonly LimitKind[] = LIMIT_KIND_NAMES

export type LimitUnit = 'money' | 'count' | 'percent'

export type LimitInfo = {
  name: string
  unit: LimitUnit
  /** state：由成交和价格变动引起，越限就给账户下锁；pretrade：每张单按「成交后」的值判，不下锁。 */
  type: 'state' | 'pretrade'
  /** 可选的动作；事前型没有「锁定」。 */
  actions: readonly LimitAction[]
  /** 一句话口径，面板提示与文档用。 */
  basis: string
}

export const LIMIT_INFO: Record<LimitKind, LimitInfo> = {
  dailyLoss: {
    get name() {
      return i18n._({ id: 'execution.risk.limit.dailyLoss.name', message: '日亏限额' })
    },
    unit: 'money',
    type: 'state',
    actions: ['notify', 'reduceOnly', 'lock'],
    get basis() {
      return i18n._({
        id: 'execution.risk.limit.dailyLoss.description',
        message:
          '今日已平净盈亏（含手续费）加今日新开仓位的浮动和开仓手续费，再加台账里已有今日付出的资金费（收到的不抵亏损，逐笔分开看；OKX、币安与模拟盘目前还不自动记录）；不含隔夜仓位的浮动',
      })
    },
  },
  dailyProfit: {
    get name() {
      return i18n._({ id: 'execution.risk.limit.dailyProfit.name', message: '日盈上限' })
    },
    unit: 'money',
    type: 'state',
    actions: ['notify', 'reduceOnly', 'lock'],
    get basis() {
      return i18n._({
        id: 'execution.risk.limit.dailyProfit.description',
        message:
          '今日已平净盈亏（含手续费）加今日新开仓位的浮动和开仓手续费，再加台账里已有今日资金费收付净额（OKX、币安与模拟盘目前还不自动记录）；不含隔夜仓位的浮动；盈利方向到了就不让再开新仓',
      })
    },
  },
  consecutiveLosses: {
    get name() {
      return i18n._({ id: 'execution.risk.limit.consecutiveLosses.name', message: '连亏阈值' })
    },
    unit: 'count',
    type: 'state',
    actions: ['notify', 'reduceOnly', 'lock'],
    get basis() {
      return i18n._({
        id: 'execution.risk.limit.consecutiveLosses.description',
        message: '今日连续亏损的平仓笔数；亏损达到「亏损阈值」才算一次亏，小亏、盈利、平局都断开',
      })
    },
  },
  maxTrades: {
    get name() {
      return i18n._({ id: 'execution.risk.limit.maxTrades.name', message: '最大笔数' })
    },
    unit: 'count',
    type: 'pretrade',
    actions: ['notify', 'reduceOnly'],
    get basis() {
      return i18n._({
        id: 'execution.risk.limit.maxTrades.description',
        message: '今日开仓成交的委托数，加上还挂着的开仓单',
      })
    },
  },
  grossExposure: {
    get name() {
      return i18n._({ id: 'execution.risk.limit.grossExposure.name', message: '总名义敞口' })
    },
    unit: 'money',
    type: 'pretrade',
    actions: ['notify', 'reduceOnly'],
    get basis() {
      return i18n._({
        id: 'execution.risk.limit.grossExposure.description',
        message: '账户内各品种市值的绝对值之和（期货、永续按名义值），在途开仓单按最坏情况计入',
      })
    },
  },
  topConcentration: {
    get name() {
      return i18n._({ id: 'execution.risk.limit.topConcentration.name', message: 'Top-1 集中度' })
    },
    unit: 'percent',
    type: 'pretrade',
    actions: ['notify', 'reduceOnly'],
    get basis() {
      return i18n._({
        id: 'execution.risk.limit.topConcentration.description',
        message: '最大单品种市值占总名义敞口的比例；仓位不止一个品种时才有意义',
      })
    },
  },
}

export const limitName = (kind: LimitKind): string => LIMIT_INFO[kind].name

const COUNT = /^[1-9]\d{0,8}$/

/** 校验并规范化一条限额；不合法返回原因。 */
export function checkLimit(input: unknown): Limit | string {
  if (typeof input !== 'object' || input === null)
    return i18n._({ id: 'execution.risk.limitNotObject', message: '限额不是对象' })
  const raw = input as Record<string, unknown>
  const kind = raw.kind as LimitKind
  if (!LIMIT_KINDS.includes(kind)) return i18n._({ id: 'execution.risk.unknownKind', message: '不认得这种限额' })
  const info = LIMIT_INFO[kind]
  if (typeof raw.accountId !== 'string' || raw.accountId === '')
    return i18n._({ id: 'execution.risk.missingAccount', message: '缺账户' })
  const action = raw.action as LimitAction
  if (!info.actions.includes(action))
    return i18n._({ id: 'execution.risk.noSuchAction', message: '{name}没有这个动作', values: { name: info.name } })
  const value = normalize(raw.value)
  if (value === null)
    return i18n._({ id: 'execution.risk.notDecimal', message: '{name}要是十进制数', values: { name: info.name } })
  if (info.unit === 'count' && !COUNT.test(value))
    return i18n._({ id: 'execution.risk.notCount', message: '{name}要是不小于 1 的整数', values: { name: info.name } })
  if (info.unit === 'money' && !parseDec(value)!.gt(0))
    return i18n._({ id: 'execution.risk.mustBePositive', message: '{name}要大于 0', values: { name: info.name } })
  if (info.unit === 'percent' && (!parseDec(value)!.gt(0) || parseDec(value)!.gt(100)))
    return i18n._({
      id: 'execution.risk.badPercent',
      message: '{name}要在 0 到 100 之间（不含 0）',
      values: { name: info.name },
    })
  let lossThreshold: string | null = null
  if (kind === 'consecutiveLosses') {
    lossThreshold = normalize(raw.lossThreshold ?? '0')
    if (lossThreshold === null || parseDec(lossThreshold)!.lt(0))
      return i18n._({ id: 'execution.risk.badLossThreshold', message: '亏损阈值要是不小于 0 的十进制数' })
  } else if (raw.lossThreshold !== undefined && raw.lossThreshold !== null)
    return i18n._({ id: 'execution.risk.noLossThreshold', message: '{name}没有亏损阈值', values: { name: info.name } })
  return { kind, accountId: raw.accountId, value, action, lossThreshold }
}

const ACTION_RANK: Record<LimitAction, number> = { notify: 0, reduceOnly: 1, lock: 2 }

/** 从 old 改成 next 是不是放宽：上限调高、亏损阈值调高、动作变弱、删除都算（决策记录 0021）。 */
function isLoosening(old: Limit | null, next: Limit | null): boolean {
  if (old === null) return false
  if (next === null) return true
  if (old.kind !== next.kind || old.accountId !== next.accountId) return true
  if (dec(next.value).gt(dec(old.value))) return true
  if (ACTION_RANK[next.action] < ACTION_RANK[old.action]) return true
  return dec(next.lossThreshold ?? '0').gt(dec(old.lossThreshold ?? '0'))
}

function sameLimit(a: Limit, b: Limit): boolean {
  return (
    a.kind === b.kind &&
    a.accountId === b.accountId &&
    dec(a.value).eq(dec(b.value)) &&
    a.action === b.action &&
    dec(a.lossThreshold ?? '0').eq(dec(b.lossThreshold ?? '0'))
  )
}

/** 这次改动落地会怎样：对话框做确认页用（不改数据）。 */
export type ChangePreview = {
  /** new 新增 · tighten 收紧 · loosen 放宽 · delete 删除（放宽） · same 没变 */
  change: 'new' | 'tighten' | 'loosen' | 'delete' | 'same'
  immediate: boolean
  before: Limit | null
  after: Limit | null
}

export function previewChange(
  limits: readonly Limit[],
  next: Limit | null,
  target: { accountId: string; kind: LimitKind },
): ChangePreview {
  const before = limits.find((item) => item.kind === target.kind && item.accountId === target.accountId) ?? null
  if (next === null)
    return { change: before === null ? 'same' : 'delete', immediate: before === null, before, after: null }
  if (before === null) return { change: 'new', immediate: true, before, after: next }
  if (sameLimit(before, next)) return { change: 'same', immediate: true, before, after: next }
  return isLoosening(before, next)
    ? { change: 'loosen', immediate: false, before, after: next }
    : { change: 'tighten', immediate: true, before, after: next }
}
