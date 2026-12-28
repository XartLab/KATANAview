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

/** 本机模拟撮合下试跑用的 K 线：只为当场看到下单，不改策略默认。 */
export const TRIAL_BAR = '1-MINUTE-LAST-EXTERNAL'
