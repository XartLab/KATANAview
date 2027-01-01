// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'
import type { SchemeId } from '../../styles/trade-colors'

/** 四套配色在界面上叫什么：设置与初始化界面共用。TradingView 是产品名，不翻。 */
export const SCHEME_NAMES: Record<SchemeId, MessageDescriptor> = {
  tradingview: { id: 'scheme.tradingview', message: 'TradingView' },
  bluered: msg`蓝红`,
  cn: msg`红涨绿跌`,
  custom: msg`自定义`,
}
