// SPDX-License-Identifier: AGPL-3.0-only
// 启动表单的两项名义上限给什么建议值（#3324）。引擎给了就用引擎的；定投引擎算不了第一笔，
// 照这次填的参数给：单笔 = 每期金额，最大仓位 = 总投入上限。别的数都推不出来，不给。
import type { EnginePreviewResult } from '@katanaview/market/wire/engine'
import { suggestedCaps, type CapValues, type ParamDraft } from './run-center-model'

const positive = (value: ParamDraft | undefined): string | null => {
  const text = typeof value === 'string' ? value.trim() : ''
  return /^\d+(\.\d+)?$/.test(text) && Number(text) > 0 ? text : null
}

export type CapSuggestion = { source: 'engine' | 'dca'; values: CapValues }

export function capSuggestion(
  result: EnginePreviewResult | null,
  catalogId: string | null,
  draft: Record<string, ParamDraft>,
): CapSuggestion | null {
  if (!result) return null
  if (result.ok) {
    const values = suggestedCaps(result.preview)
    return values ? { source: 'engine', values } : null
  }
  if (result.kind !== 'no_estimate' || catalogId !== 'dca') return null
  const maxNotional = positive(draft.amount)
  const maxPositionNotional = positive(draft.capital)
  return maxNotional && maxPositionNotional ? { source: 'dca', values: { maxNotional, maxPositionNotional } } : null
}

export type RiskSuggestion =
  | { value: string; cap: string; isDefault: boolean }
  | { value: null; why: 'no_preview' | 'no_cap' | 'no_estimate'; reason: string | null }

// 反推时只用上限的 95%：开仓时止损距离比预估时窄一点，名义金额不至于立刻超限。
// 0.95 是试定值，待定：预估与实际开仓的偏差还没量过（测量票 #3349）。
const CAP_HEADROOM = 0.95

/**
 * 单笔风险的建议值：第一笔名义金额不超过两项名义上限里较小那个的 95%（上限本身由引擎按账户权益换算，一般较小的是单笔上限）。
 * 名义金额随单笔风险成正比：风险 = 这次预估用的风险 × 上限 × 95% ÷ 这次预估的名义金额，向下取到 0.01（同引擎的金额取整）。
 * 不高过策略默认值：建议值只往下收，不替人加大风险。
 * 数量按最小下单单位取整，算出来的可能还略超：表单看到超限就拿新的预估再算一次，只会变小。
 */
export function riskSuggestion(
  result: EnginePreviewResult,
  caps: readonly (string | undefined)[],
  asked: string,
  fallback: string,
): RiskSuggestion {
  if (!result.ok) return { value: null, why: 'no_preview', reason: null }
  const limits = caps.filter((cap): cap is string => positive(cap) !== null)
  if (limits.length === 0) return { value: null, why: 'no_cap', reason: null }
  const cap = limits.reduce((low, next) => (Number(next) < Number(low) ? next : low))
  const { estimate, reason } = result.preview
  const notional = Number(estimate?.notional)
  const fits = Math.floor(((Number(asked) * Number(cap) * CAP_HEADROOM) / notional) * 100) / 100
  const isDefault = positive(fallback) !== null && Number(fallback) <= fits
  const value = isDefault ? Number(fallback) : fits
  if (!Number.isFinite(fits) || value <= 0)
    return { value: null, why: 'no_estimate', reason: reason ?? estimate?.noOrderReason ?? null }
  return { value: String(value), cap, isDefault }
}

/** 本机模拟撮合下试跑用的 K 线：只为当场看到下单，不改策略默认。 */
export const TRIAL_BAR = '1-MINUTE-LAST-EXTERNAL'

/**
 * 把单笔风险的建议写进草稿。asked 是发预估时那一格的值：对不上说明人在等答复时接手了（手填策略默认值时请求不变，
 * 那次预估照样有效），不动它。
 */
export function fillRisk<T>(draft: Record<string, T>, asked: T | undefined, value: string): Record<string, T | string> {
  return draft.risk === asked ? { ...draft, risk: value } : draft
}
