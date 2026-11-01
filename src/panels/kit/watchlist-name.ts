// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { ListAutoName } from './watchlist-auto-name'

// 自选列表与分组的自动名按当前语言显示（照工作区的 workspace-name.ts，#1506）：创建时存标记，显示时再翻；
// 用户改过名（rename 去掉标记）的照用户写的。文案归「新建数据的名字」一类（context newdata）。

const MAX_BASE = 61

/** 标记 → 当前语言的名字（调用时取当时的语言）。 */
export function listAutoNameText(auto: ListAutoName): string {
  if (auto.kind === 'default') return t({ message: '自选', context: 'newdata' })
  if (auto.kind === 'list') {
    const n = auto.n
    return t({ message: `列表 ${n}`, context: 'newdata' })
  }
  if (auto.kind === 'group') {
    const n = auto.n
    return t({ message: `分组 ${n}`, context: 'newdata' })
  }
  const base = (typeof auto.of === 'string' ? auto.of : listAutoNameText(auto.of)).slice(0, MAX_BASE)
  return t({ message: `${base} 副本`, context: 'newdata' })
}

/** 界面、日志里显示的名字：有自动名标记就按当前语言翻，否则就是存的名字。 */
export const watchlistName = (entry: { name: string; autoName?: ListAutoName }): string =>
  entry.autoName ? listAutoNameText(entry.autoName) : entry.name
