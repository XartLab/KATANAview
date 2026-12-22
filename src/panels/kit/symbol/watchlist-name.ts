// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { ListAutoName } from './watchlist-auto-name'

// 自选列表与分组的自动名按当前语言显示（照工作区的 workspace-name.ts，#1506）：创建时存标记，显示时再翻；
// 用户改过名（rename 去掉标记）的照用户写的。文案归「新建数据的名字」一类（context newdata）。

const MAX_BASE = 61

/** 旗标颜色 → 当前语言的名字（旗标列表的名字跟颜色走，文案归 newdata）。没列出来的颜色原样返回。 */
function flagText(color: string): string {
  switch (color) {
    case 'red':
      return t({ message: '红旗', context: 'newdata' })
    case 'blue':
      return t({ message: '蓝旗', context: 'newdata' })
    case 'green':
      return t({ message: '绿旗', context: 'newdata' })
    case 'orange':
      return t({ message: '橙旗', context: 'newdata' })
    case 'purple':
      return t({ message: '紫旗', context: 'newdata' })
    case 'cyan':
      return t({ message: '青旗', context: 'newdata' })
    case 'pink':
      return t({ message: '粉旗', context: 'newdata' })
    default:
      return color
  }
}

/** 标记 → 当前语言的名字（调用时取当时的语言）。 */
export function listAutoNameText(auto: ListAutoName): string {
  if (auto.kind === 'copy') {
    const base = (typeof auto.of === 'string' ? auto.of : listAutoNameText(auto.of)).slice(0, MAX_BASE)
    return t({ message: `${base} 副本`, context: 'newdata' })
  }
  if (auto.kind === 'default') return t({ message: '自选', context: 'newdata' })
  if (auto.kind === 'flag') return flagText(auto.color)
  if (auto.kind === 'all') return t({ message: '全部', context: '自选视图' })
  if (auto.kind === 'ungrouped') return t({ message: '未分组', context: '自选视图' })
  if (auto.kind === 'list') {
    const n = auto.n
    return t({ message: `列表 ${n}`, context: 'newdata' })
  }
  const n = auto.n
  return t({ message: `分组 ${n}`, context: 'newdata' })
}

/** 旗标列表的名字（建列表时存进 name 当兜底，显示时经 watchlistName 按当前语言翻）。 */
export const flagName = (color: string): string => listAutoNameText({ kind: 'flag', color })

/** 界面、日志里显示的名字：有自动名标记就按当前语言翻，否则就是存的名字。 */
export const watchlistName = (entry: { name: string; autoName?: ListAutoName }): string =>
  entry.autoName ? listAutoNameText(entry.autoName) : entry.name

/** 列表颜色的名字（W12，「列表颜色」菜单里写）：七色同旗标。 */
export function listColorName(color: string): string {
  switch (color) {
    case 'red':
      return t({ message: '红', context: '列表颜色' })
    case 'blue':
      return t({ message: '蓝', context: '列表颜色' })
    case 'green':
      return t({ message: '绿', context: '列表颜色' })
    case 'orange':
      return t({ message: '橙', context: '列表颜色' })
    case 'purple':
      return t({ message: '紫', context: '列表颜色' })
    case 'cyan':
      return t({ message: '青', context: '列表颜色' })
    case 'pink':
      return t({ message: '粉', context: '列表颜色' })
    default:
      return color
  }
}
