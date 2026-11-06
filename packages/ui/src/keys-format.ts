import { formatForDisplay } from '@tanstack/hotkeys'

// 键的显示：一个键串拆成几块、写成提示文字、当前平台。与快捷键表无关（表在内核的 src/hotkeys）。
// 内核那层不许依赖前端包，组件库也不许依赖应用，所以这两处各有一份：改显示规则时 src/hotkeys/match.ts 一起改。

export type HotkeyPlatform = 'mac' | 'windows' | 'linux'

export function currentPlatform(): HotkeyPlatform {
  if (typeof navigator === 'undefined') return 'linux'
  const text = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase()
  return text.includes('mac') ? 'mac' : text.includes('win') ? 'windows' : 'linux'
}

const DISPLAY = { useSymbols: { modifiers: true, keys: false } } as const

/** 一个键拆成显示用的几块：macOS 上 ⌘⇧⌥⌃ 符号，别处 Ctrl / Shift / Alt 字样；按键名保持原样（Delete、F10）。 */
export const keyParts = (keys: string, platform?: HotkeyPlatform): string[] =>
  formatForDisplay(keys, { ...DISPLAY, platform: platform ?? currentPlatform(), parts: true })

/** 提示和无障碍文字里写的键，如 `Ctrl+Shift+S`、macOS 上 `⇧ ⌘ S`。 */
export const keysText = (keys: string, platform?: HotkeyPlatform): string =>
  formatForDisplay(keys, { ...DISPLAY, platform: platform ?? currentPlatform() })
