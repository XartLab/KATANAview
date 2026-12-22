// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { TriggerPxType } from '@katanaview/ledger'
import { textOf, type Text } from '../../../i18n/text'

// 止盈止损触发价类型的名字：下单面板的选项、图上腿的标题与右键菜单共用。
export const TRIGGER_NAMES: Record<TriggerPxType, Text> = {
  last: msg`最新价`,
  mark: msg`标记价`,
  index: msg`指数价`,
}

export const triggerName = (type: TriggerPxType): string => textOf(TRIGGER_NAMES[type])
