// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { textOf } from '../../../i18n/text'
import { hotkeyKeys } from '../../../hotkeys/match'
import type { MenuEntry, PanelContext } from '../../kit/types'
import { ChartTypeIcon } from './ChartTypeIcon'
import { applyIntradayPreset } from '../intraday/intraday-preset'
import {
  CHART_TYPE_GROUPS,
  CHART_TYPE_HOTKEYS,
  CHART_TYPES,
  chooseChartType,
  chooseFootprint,
  FOOTPRINT_NAME,
  FOOTPRINT_PRESETS,
  labelOf,
  set,
} from '../shared'

// 图型的菜单项：工具条的图型下拉与图上右键的「图型 ▸」是同一份（右键菜单在 ChartBody，工具条在 spec，所以放在这里）。

/** 图型下拉里「成交量轨迹 ▸」（Footprint）的子菜单：内容与显示方式几项（带快捷键）、分隔线、成交量轨迹设置…。 */
const footprintEntries = (ctx: PanelContext): MenuEntry[] => {
  const footprint = ctx.settings.chartType === 'footprint'
  return [
    ...FOOTPRINT_PRESETS.map((preset): MenuEntry => ({
      type: 'item',
      label: textOf(preset.label),
      keys: preset.hotkey && hotkeyKeys(preset.hotkey),
      checked:
        footprint &&
        (preset.content
          ? ctx.settings.footprintContent === preset.content
          : ctx.settings.footprintMode === preset.mode),
      onSelect: () => chooseFootprint(ctx, preset),
    })),
    { type: 'separator' },
    { type: 'item', label: t`${textOf(FOOTPRINT_NAME)}设置…`, onSelect: () => ctx.openSettings('footprint') },
  ]
}

/**
 * 图型下拉照 TradingView：按组排、组间分隔线，每行右边一颗收藏星，有快捷键的标出键。Footprint 一项带子菜单（照 ATAS 的 Footprint ▸），
 * 点这一行本身是切到 Footprint，子菜单里再选内容。
 */
export const chartTypeEntries = (ctx: PanelContext, { flat = false } = {}): MenuEntry[] => {
  const favorites = ctx.settings.favoriteChartTypes as string[]
  const row = (id: string): MenuEntry[] => {
    const common = {
      label: labelOf(CHART_TYPES, id),
      icon: <ChartTypeIcon id={id} />,
      keys: CHART_TYPE_HOTKEYS[id] && hotkeyKeys(CHART_TYPE_HOTKEYS[id]),
      checked: ctx.settings.chartType === id,
      favorite: {
        on: favorites.includes(id),
        onToggle: () =>
          set(
            ctx,
            'favoriteChartTypes',
            favorites.includes(id) ? favorites.filter((item) => item !== id) : [...favorites, id],
          ),
      },
      onSelect: () => chooseChartType(ctx, id),
    }
    if (id !== 'footprint') return [{ type: 'item', ...common }]
    // 平铺（⋮ 里的「图表类型：…」本身已是二级菜单，里面不能再有一层，#1832）：成交量轨迹的几项内联在它这一行下面。
    return flat
      ? [{ type: 'item', ...common }, ...footprintEntries(ctx), { type: 'separator' }]
      : [{ type: 'submenu', ...common, entries: footprintEntries(ctx) }]
  }
  return [
    ...CHART_TYPE_GROUPS.flatMap((ids, index): MenuEntry[] => [
      ...(index ? [{ type: 'separator' } as const] : []),
      ...ids.flatMap(row),
    ]),
    // 分时预设（#459）：不是图型，是一组设置的快捷入口（基线图、昨收为基准、区间 1 天、均价线），放在图型的最后。
    { type: 'separator' },
    { type: 'item', label: t`分时（昨收为基准）`, onSelect: () => applyIntradayPreset(ctx) },
  ]
}
