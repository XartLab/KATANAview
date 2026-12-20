// SPDX-License-Identifier: AGPL-3.0-only
import { matchHotkey, type HotkeyPlatform, type KeyEventLike } from '../../hotkeys/match'
import { isTextEntry } from '../../panels/kit/ask-agent'

// 布局撤销的键（#2278）：跟图表的撤销同一组键（Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z），按焦点分。
// - 焦点在图表里：一律留给图表，图表没有可撤的也不转给布局，免得一个键时撤图时撤布局。「图表里」是整个图表格子：
//   绘图区（.kc-chart，图表自己的键盘处理挂在那里），加上格子标题栏里的图表工具栏（周期、指标、图表的撤销按钮）。
//   工具栏不在 .kc-chart 里面，只看 .kc-chart 的话，点了工具栏再按 Ctrl+Z 撤的是布局（#2283 审查）；
// - 文字输入框、菜单、对话框里不拦（输入框自己的撤销、对话框是模态的）；别处已经办过的（defaultPrevented）不拦。
// 只看事件与目标的几个字段，单测不用起 DOM。

const SKIP = '.kc-chart,.kc-pane:has(.kc-chart),[role="dialog"],[role="menu"]'

/** 这次按键要不要撤销 / 重做布局；不是布局撤销的键、或焦点不该归布局时是 null。 */
export function layoutKeyStep(
  event: KeyEventLike & { target: EventTarget | null; defaultPrevented: boolean; isComposing?: boolean },
  platform?: HotkeyPlatform,
): 'undo' | 'redo' | null {
  if (event.defaultPrevented || event.isComposing) return null
  const action = matchHotkey(event, ['workspace'], platform)
  if (action !== 'workspace.undoLayout' && action !== 'workspace.redoLayout') return null
  if (isTextEntry(event.target)) return null
  const node = event.target as { closest?: (selector: string) => unknown } | null
  if (typeof node?.closest === 'function' && node.closest(SKIP) != null) return null
  return action === 'workspace.undoLayout' ? 'undo' : 'redo'
}
