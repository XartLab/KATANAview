// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { parseHotkey, type HotkeyChord } from '@tanstack/hotkeys'
import { hotkeyConflicts, keysOf, type HotkeyBindings } from '../hotkeys/bindings'
import {
  HOTKEY_CATEGORIES,
  HOTKEY_SCOPES,
  HOTKEYS,
  type HotkeyCategory,
  type HotkeyDef,
  type HotkeyId,
} from '../hotkeys/hotkey-table'
import { keysText, type HotkeyPlatform } from '../hotkeys/match'

// 「设置 › 快捷键」的纯逻辑（#239）：按分类分组、搜索、录到一个键时能不能存。页面在 HotkeySettingsPage.tsx。

const DEFS: readonly HotkeyDef[] = HOTKEYS

export type HotkeyGroup = { category: HotkeyCategory; title: string; defs: readonly HotkeyDef[] }

/**
 * 按分类分组（分类的顺序即快捷键表里的顺序），只留跟搜索词对得上的动作：动作名、分类名、范围名，或者现在的键
 * （照 VS Code 键盘快捷方式编辑器的搜索，命令名和键都能搜，待核对）。键按这台电脑显示的写法比（Ctrl+Shift+S、⇧ ⌘ S），也认表里的写法（Mod+Shift+S）。
 */
export function hotkeyGroups(query: string, bindings: HotkeyBindings, platform?: HotkeyPlatform): HotkeyGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hit = (def: HotkeyDef) => {
    if (words.length === 0) return true
    const keys = keysOf(def.id, bindings)
    const text = [
      def.name,
      HOTKEY_CATEGORIES[def.category],
      HOTKEY_SCOPES[def.scope],
      ...keys,
      ...keys.map((key) => keysText(key, platform)),
    ]
      .join(' ')
      .toLowerCase()
    return words.every((word) => text.includes(word))
  }
  return (Object.keys(HOTKEY_CATEGORIES) as HotkeyCategory[])
    .map((category) => ({
      category,
      title: HOTKEY_CATEGORIES[category],
      defs: DEFS.filter((def) => def.category === category && hit(def)),
    }))
    .filter((group) => group.defs.length > 0)
}

/** 「动作名」（范围）：动作名与范围名在快捷键表里，还没搬进 Lingui。 */
const quoted = (name: string, scope: string) => t`「${name}」（${scope}）`

/**
 * 录到的键能不能给这个动作：能存是 null，不能存是写给用户看的原因（录键器把它当拒绝，继续等下一个键）。
 * 撞车不存（照 ATAS X Hot keys 改键时的冲突提示，待核对）；全局的键要带 Ctrl / ⌘ / Alt，不然在输入框里打字也会被它拦走。
 */
export function rejectHotkey(
  id: HotkeyId,
  keys: string,
  bindings: HotkeyBindings,
  platform?: HotkeyPlatform,
): string | null {
  const def = DEFS.find((item) => item.id === id)
  if (!def) return null
  if (def.scope === 'global') {
    const parsed = parseHotkey(keys as HotkeyChord, platform)
    const shown = keysText(keys, platform)
    if (!parsed.ctrl && !parsed.meta && !parsed.alt) return t`全局快捷键要带 Ctrl、⌘ 或 Alt：${shown} 没有存`
  }
  const clash = hotkeyConflicts(id, [keys], bindings)
  if (clash.length === 0) return null
  const names = clash
    .map((other) => quoted(other.name, HOTKEY_SCOPES[other.scope]))
    .join(t({ message: '、', context: '列举' }))
  const shown = keysText(keys, platform)
  return t`${shown} 已经给了${names}，没有存`
}
