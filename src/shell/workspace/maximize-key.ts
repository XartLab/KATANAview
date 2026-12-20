// SPDX-License-Identifier: AGPL-3.0-only
import { isTextEntry } from '../../panels/kit/ask-agent'

// 最大化 / 还原当前格子的键（#2295，键在快捷键表的 workspace.maximizePane）：照 App 里「.」快捷菜单的做法，
// 文字输入框里（品种搜索框、Agent 对话框的输入框）、输入法正在组字时、菜单与对话框里、别处已经办过的（defaultPrevented）都不触发（PR #2298 审查）。
// 只看事件与目标的几个字段，单测不用起 DOM。

const POPUP = '[role="dialog"],[role="menu"]'

/** 按下最大化的键时，焦点所在的地方让不让它最大化格子。 */
export function maximizeKeyApplies(event: {
  target: EventTarget | null
  defaultPrevented: boolean
  isComposing?: boolean
}): boolean {
  if (event.defaultPrevented || event.isComposing || isTextEntry(event.target)) return false
  const node = event.target as { closest?: (selector: string) => unknown } | null
  return !(typeof node?.closest === 'function' && node.closest(POPUP) != null)
}
