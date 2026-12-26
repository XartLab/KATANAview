// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  ENGINE_LIMIT_FIELDS,
  type EngineLimitField,
  type EngineLimitValue,
  type EngineLimitValues,
} from '@katanaview/market/wire/engine'
import { compareDecimal } from '@katanaview/market/wire/engine-budget'

// 引擎节点限额的表单规则（k-atana#3840）。空着是不查（null）。

const INT_FIELDS: readonly EngineLimitField[] = ['max_fills_per_window', 'fill_window_secs']

export const engineLimitName = (field: EngineLimitField): string =>
  ({
    max_notional: t`单笔名义上限（计价币）`,
    max_daily_loss: t`日亏线（计价币）`,
    max_position_notional: t`持仓名义上限（计价币）`,
    price_band: t`限价偏离上限（比例，0.02 是 2%）`,
    max_quote_age: t`行情最长多旧（秒）`,
    max_spread_bps: t`买卖价差上限（基点）`,
    max_fills_per_window: t`窗口内成交张数上限`,
    fill_window_secs: t`成交计数窗口（秒）`,
  })[field]

export const limitText = (value: EngineLimitValue | undefined): string =>
  value === null || value === undefined ? '' : String(value)

/** 表单里改过的项；有填错的就返回出错的字段。 */
export function changedLimits(
  current: EngineLimitValues,
  draft: Partial<Record<EngineLimitField, string>>,
): { ok: true; values: EngineLimitValues } | { ok: false; field: EngineLimitField } {
  const values: EngineLimitValues = {}
  for (const field of ENGINE_LIMIT_FIELDS) {
    const text = draft[field]?.trim()
    if (text === undefined || text === limitText(current[field])) continue
    if (text === '') {
      if (field === 'fill_window_secs') return { ok: false, field }
      values[field] = null
      continue
    }
    const pattern = INT_FIELDS.includes(field) ? /^[1-9]\d*$/ : /^\d+(\.\d+)?$/
    if (!pattern.test(text) || Number(text) <= 0) return { ok: false, field }
    values[field] = INT_FIELDS.includes(field) ? Number(text) : text
  }
  return { ok: true, values }
}

/** 放宽的项：数值变大或改成不查；成交计数窗口反过来。原来不查的怎么改都是收紧。和引擎同一条规则，引擎仍会自己再判。 */
export function loosenedLimits(current: EngineLimitValues, values: EngineLimitValues): EngineLimitField[] {
  return ENGINE_LIMIT_FIELDS.filter((field) => {
    const next = values[field]
    const old = current[field]
    if (next === undefined || old === null || old === undefined) return false
    if (next === null) return true
    const diff = compareDecimal(String(next), String(old))
    return field === 'fill_window_secs' ? diff < 0 : diff > 0
  })
}

/** 这次是不是收紧了日亏线（可能让现有持仓立刻平仓并锁定当日）。 */
export const tightensDailyLoss = (current: EngineLimitValues, values: EngineLimitValues): boolean =>
  values.max_daily_loss !== undefined &&
  values.max_daily_loss !== null &&
  !loosenedLimits(current, values).includes('max_daily_loss')

/** 离某个时刻还有多久，写成「X 小时 Y 分钟」。 */
export function timeLeft(until: string, now: number): string {
  const minutes = Math.max(0, Math.ceil((Date.parse(until) - now) / 60_000))
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60]
  return t`${hours} 小时 ${rest} 分钟`
}
