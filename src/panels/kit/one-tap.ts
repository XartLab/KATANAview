// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { FieldSpec } from './types'

// 一键交易（照 TradingView 图表设置 › Trading 的 One-tap trading，2026-10-17 TradingView Paper Trading 实测）：
// 关着（默认）时平仓、反手先弹确认；打开后点了就发。全局只有一个开关（存在个人偏好里），图、仓位簿的设置页「交易」里都画它，改的是同一个。
export const ONE_TAP_FIELD: FieldSpec = {
  key: 'oneTap',
  label: msg`一键交易`,
  tab: 'trading',
  type: 'bool',
  default: false,
  pref: 'oneTap',
  tip: msg({
    message: '关着（默认）：平仓、反手先弹确认。打开：点了就发，不再确认。所有图和仓位表共用这一个开关。',
    context: 'tooltip',
  }),
}
