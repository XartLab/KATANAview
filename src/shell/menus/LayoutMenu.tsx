// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { LayoutGrid } from 'lucide-react'
import { createPresetTree, LAYOUT_PRESETS, splitCells, type LayoutPresetId } from '../../workspace/pane/split-tree'
import { PRESET_NAMES } from '../workspace/layout-preset-names'

// 顶栏「布局」（#706）：照 TradingView 顶部工具条的 Layout setup（选了就把图表那块按预设分格）。
// 菜单照它的样子按图数分行，每行左边是图数、右边是这几种排法的小图标；图标就是按预设的分格树画的，跟套用后的样子一致。
// 只列 1–9 图（出处与取舍见 split-tree.ts 的 LAYOUT_PRESETS）。TradingView 菜单下半截的「布局内同步」我们在工作区的同步开关里，这里不重复。

const COUNTS = [...new Set(LAYOUT_PRESETS.map((preset) => preset.count))]
const ICON = 18
const INSET = 1.5

/** 预设的小图标：外框加每一格的边框，格子由分格树算出来。 */
function PresetIcon({ preset, count }: { preset: LayoutPresetId; count: number }) {
  const tree = createPresetTree(
    preset,
    Array.from({ length: count }, (_, index) => `c${index}`),
  )
  const span = ICON - INSET * 2
  return (
    <svg className="kc-layout-icon" viewBox={`0 0 ${ICON} ${ICON}`} width={ICON} height={ICON} aria-hidden="true">
      {tree &&
        splitCells(tree).map((cell, index) => (
          <rect
            key={index}
            x={INSET + cell.x * span}
            y={INSET + cell.y * span}
            width={cell.width * span}
            height={cell.height * span}
            rx={1}
          />
        ))}
    </svg>
  )
}

export function LayoutMenu({ onPick }: { onPick: (preset: LayoutPresetId) => void }) {
  const { i18n, t } = useLingui()
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        className="kc-tab-add kc-layout-trigger"
        aria-label={t`布局`}
        title={t({ message: '布局：多图排列', context: 'tooltip' })}
      >
        <LayoutGrid />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" sideOffset={2} className="kc-layout-menu" aria-label={t`布局`}>
        {COUNTS.map((count) => (
          <div key={count} className="kc-layout-row" role="group" aria-label={t`${count} 张图`}>
            <span className="kc-layout-count" aria-hidden="true">
              {count}
            </span>
            {LAYOUT_PRESETS.filter((preset) => preset.count === count).map((preset) => {
              const name = i18n._(PRESET_NAMES[preset.id])
              return (
                <DropdownMenuItem
                  key={preset.id}
                  bare
                  className="kc-layout-item"
                  aria-label={name}
                  title={name}
                  onSelect={() => onPick(preset.id)}
                >
                  <PresetIcon preset={preset.id} count={count} />
                </DropdownMenuItem>
              )
            })}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
