// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检共用类型、检查项开关与交易操作安全护栏。
// 硬规矩：自动操作不点下单、平仓、撤单、急停（#3739）。

export type SweepFinding = {
  rule: string
  what: string
  where: string
  text: string
}

export type CheckStatus = 'ok' | 'failed' | 'not-measured'

export type CheckMetric = {
  panel: string
  size: string
  check: string
  status: CheckStatus
  checked: number
  failedCount: number
  notMeasuredCount: number
  note?: string
}

export type CheckSummary = {
  check: string
  status: CheckStatus
  checked: number
  failedCount: number
  notMeasuredCount: number
  findings: SweepFinding[]
  note?: string
}

export type TradeControlInfo = {
  text?: string
  ariaLabel?: string
  title?: string
  testId?: string
  className?: string
  id?: string
  tradeAction?: string
  estop?: string
}

const UNSAFE_ATTR_RE =
  /\b(kc-ot-submit|kc-estop|estop|emergency-stop|submit-order|place-order|close-position|close-all|cancel-order|cancel-all|liquidate|flatten|kill-switch)\b/i

const UNSAFE_ZH_RE =
  /下单|提交委托|买入|卖出|做多|做空|开多|开空|平多|平空|平仓|全平|一键平仓|市价平仓|反手|撤单|全撤|全部撤单|撤销委托|急停|紧急停止|强平|确认下单|确认委托|确认撤单|确认平仓/

const UNSAFE_EN_RE =
  /\b(buy|sell|long|short|submit\s+order|place\s+order|confirm\s+order|close\s+position|close\s+all|flatten|liquidate|cancel\s+order|cancel\s+all|emergency\s+stop|e-stop|estop|kill\s+switch)\b/i

/** 判定一个控件是否属于下单、平仓、撤单或急停等交易危险动作；命中的控件禁止自动点击。 */
export function isUnsafeTradeControl(info: TradeControlInfo): boolean {
  if ((info.tradeAction ?? '').trim() !== '' || (info.estop ?? '').trim() !== '') return true
  const attrs = [info.className, info.id, info.testId].filter(Boolean).join(' ')
  if (UNSAFE_ATTR_RE.test(attrs)) return true
  const labels = [info.text, info.ariaLabel, info.title].filter(Boolean).join(' ')
  if (UNSAFE_ZH_RE.test(labels) || UNSAFE_EN_RE.test(labels)) return true
  return false
}

/** 解析 SWEEP_CHECKS（逗号分隔）；未设或为 all 时返回 null 表示启用全部检查。 */
export function parseEnabledChecks(raw: string | undefined): Set<string> | null {
  const cleaned = (raw ?? '').trim()
  if (!cleaned || cleaned.toLowerCase() === 'all') return null
  const list = cleaned
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
  return list.length ? new Set(list) : null
}

export function isCheckEnabled(enabled: Set<string> | null, name: string): boolean {
  return enabled === null || enabled.has(name.toLowerCase())
}
