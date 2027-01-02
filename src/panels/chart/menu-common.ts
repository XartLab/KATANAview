// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { hotkeyKeys } from '../../hotkeys/match'
import type { MenuEntry, PanelContext } from '../kit/types'

export const noData = () => t`没有图表数据`

/** 「转到日期」菜单项：工具条放不下时的 ⋮ 菜单用（右键菜单里没有，#1832）。 */
export const goToDateEntry = (ctx: PanelContext, label = t`转到日期`): MenuEntry => ({
  type: 'item',
  label,
  keys: hotkeyKeys('chart.goToDate'),
  hint: ctx.instance.symbol ? undefined : noData(),
  disabled: ctx.instance.symbol === null,
  onSelect: () => ctx.openPanelDialog('goToDate'),
})
