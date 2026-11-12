// SPDX-License-Identifier: AGPL-3.0-only
import { Menu } from '@base-ui/react/menu'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { SUBMENU_POSITION } from '../ui/menu-geometry'
import { createPresetTree, LAYOUT_PRESETS, splitCells, type LayoutPresetId } from '../workspace/split-tree'

// 主菜单的「布局 ›」（#706）：照 TradingView 顶部工具条的 Layout setup（选了就把图表那块按预设分格）。原先是顶栏上的一颗 ⊞，
// 跟看板工具条上「编辑布局」的 ⊞ 重复，用户 2026-11-12 定只留一个，挪进主菜单当子菜单（MainMenu.tsx）。
// 菜单照它的样子按图数分行，每行左边是图数、右边是这几种排法的小图标；图标就是按预设的分格树画的，跟套用后的样子一致。
// 只列 1–9 图（出处与取舍见 split-tree.ts 的 LAYOUT_PRESETS）。TradingView 菜单下半截的「布局内同步」我们在工作区的同步开关里，这里不重复。

/** 每种排法的名字（菜单项的无障碍名与悬停提示）：网格写「列 × 行」，其余写「上 / 下 / 左 / 右各几格」。 */
const PRESET_NAMES = {
  '1': msg`单图`,
  '2-cols': msg`2 列`,
  '2-rows': msg`2 行`,
  '3-rows': msg`3 行`,
  '3-cols': msg`3 列`,
  '3-left1-right2': msg`左 1 右 2`,
  '3-top2-bottom1': msg`上 2 下 1`,
  '3-top1-bottom2': msg`上 1 下 2`,
  '3-left2-right1': msg`左 2 右 1`,
  '4-grid': msg`2×2`,
  '4-cols': msg`4 列`,
  '4-rows': msg`4 行`,
  '4-left1-right3': msg`左 1 右 3`,
  '4-left3-right1': msg`左 3 右 1`,
  '4-top1-bottom3': msg`上 1 下 3`,
  '4-top2-bottom1-1': msg`上 2 下 2 行`,
  '4-cols2-right2': msg`左 2 列 右 2`,
  '5-top1-bottom4': msg`上 1 下 4`,
  '5-left1-right4': msg`左 1 右 4`,
  '5-top2-bottom3': msg`上 2 下 3`,
  '5-top3-bottom2': msg`上 3 下 2`,
  '5-cols': msg`5 列`,
  '5-rows': msg`5 行`,
  '6-grid-3x2': msg`3 列 × 2 行`,
  '6-grid-2x3': msg`2 列 × 3 行`,
  '6-top2-bottom4': msg`上 2 下 4`,
  '6-cols': msg`6 列`,
  '6-rows': msg`6 行`,
  '7-cols': msg`7 列`,
  '8-grid-4x2': msg`4 列 × 2 行`,
  '8-grid-2x4': msg`2 列 × 4 行`,
  '8-cols': msg`8 列`,
  '8-rows': msg`8 行`,
  '9-grid': msg`3×3`,
  '9-cols': msg`9 列`,
  '9-rows': msg`9 行`,
} satisfies Record<LayoutPresetId, unknown>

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
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger className="k-pop-item">
        {t`布局`}
        <span aria-hidden="true">›</span>
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner className="kc-menu-positioner" {...SUBMENU_POSITION}>
          <Menu.Popup className="k-pop sub kc-layout-menu" aria-label={t`布局`}>
            {COUNTS.map((count) => (
              <div key={count} className="kc-layout-row" role="group" aria-label={t`${count} 张图`}>
                <span className="kc-layout-count" aria-hidden="true">
                  {count}
                </span>
                {LAYOUT_PRESETS.filter((preset) => preset.count === count).map((preset) => {
                  const name = i18n._(PRESET_NAMES[preset.id])
                  return (
                    <Menu.Item
                      key={preset.id}
                      className="kc-layout-item"
                      aria-label={name}
                      title={name}
                      onClick={() => onPick(preset.id)}
                    >
                      <PresetIcon preset={preset.id} count={count} />
                    </Menu.Item>
                  )
                })}
              </div>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  )
}
