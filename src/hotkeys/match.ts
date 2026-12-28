// SPDX-License-Identifier: AGPL-3.0-only
import {
  formatForDisplay,
  formatHotkey,
  matchesKeyboardEvent,
  normalizeHotkey,
  parseHotkey,
  type HotkeyChord,
  type ParsedHotkeyChord,
} from '@tanstack/hotkeys'
import { keysOf } from './bindings'
import { HOTKEYS, type HotkeyDef, type HotkeyId, type HotkeyScope } from './hotkey-table'

// 键盘事件 ↔ 快捷键表。匹配、Mod 的解析、macOS 上 Option 组出怪字符时回退到物理键、显示用的符号，都交给 @tanstack/hotkeys 的纯函数
// （只用这几个函数，不用它的全局管理器：监听仍然挂在各处原来挂的地方，只是判断改成查这张表）。
// 评估记录见 #239 的 PR：自己写要重做 Mod / 死键 / 隐含 Shift / 显示这几块，它们恰好也是设置窗口改键要用的。

/** 按键事件里这里用到的几项（浏览器的、React 的键盘事件和测试里手写的都行）。target 用来认出「这一下是在输入框里打字」。 */
export type KeyEventLike = Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'> &
  Partial<Pick<KeyboardEvent, 'target'>>

export type HotkeyPlatform = 'mac' | 'windows' | 'linux'

const DEFS: readonly HotkeyDef[] = HOTKEYS

const parsedCache = new Map<string, ParsedHotkeyChord>()
const parsed = (keys: string, platform: HotkeyPlatform): ParsedHotkeyChord => {
  const cacheKey = `${platform}:${keys}`
  let value = parsedCache.get(cacheKey)
  if (!value) parsedCache.set(cacheKey, (value = parseHotkey(keys, platform)))
  return value
}

/** 焦点在文字输入框里（输入框、文本域、下拉、可编辑区域）。只看事件目标的几个字段，单测不用起 DOM。 */
export function isTextEntry(target: EventTarget | null): boolean {
  const node = target as {
    tagName?: string
    isContentEditable?: boolean
    closest?: (selector: string) => unknown
  } | null
  if (!node) return false
  if (node.isContentEditable === true) return true
  const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : ''
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return typeof node.closest === 'function' && node.closest('[contenteditable]:not([contenteditable="false"])') != null
}

const CARET_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Backspace', 'Delete'])
const EDIT_COMMANDS = new Set(['a', 'c', 'v', 'x', 'y', 'z'])

// 输入框自己要用的键：打字、移光标、删字，和 Mod 加 A / C / V / X / Y / Z。面板的快捷键监听挂在外框上，输入框里的键会冒泡
// 上去；认成快捷键就会 preventDefault，全选失效，新打的数接在旧数后面（盘口数量 100 打成 100200）。
// Enter、Escape、Tab、功能键和其余组合键不算，输入框里照样能用来呼出功能。
function editsText(event: KeyEventLike, platform: HotkeyPlatform): boolean {
  if (!isTextEntry(event.target ?? null)) return false
  const mac = platform === 'mac'
  const mod = mac ? event.metaKey : event.ctrlKey
  const other = mac ? event.ctrlKey : event.metaKey
  if (other || (mod && event.altKey)) return false
  if (mod) return CARET_KEYS.has(event.key) || EDIT_COMMANDS.has(event.key.toLowerCase())
  // macOS 上 Option 是打字用的（组字符、按词移动）；别处 Alt 组合不打字。
  if (event.altKey && !mac) return false
  return event.key.length === 1 || CARET_KEYS.has(event.key)
}

// 键一律经 keysOf 读：用户在设置里改过的（bindings.ts）优先，没改过的用表里的默认键。
const matches = (event: KeyEventLike, id: string, platform: HotkeyPlatform) =>
  !editsText(event, platform) &&
  keysOf(id).some((keys) => matchesKeyboardEvent(event as KeyboardEvent, parsed(keys, platform), platform))

/** 这次按键在给定的范围里是哪个动作；不是表里的键是 null。同一范围内没有两个动作共用一个键（单测守着），所以结果唯一。 */
export function matchHotkey(
  event: KeyEventLike,
  scopes: readonly HotkeyScope[],
  platform?: HotkeyPlatform,
): HotkeyId | null {
  const where = platform ?? currentPlatform()
  for (const def of DEFS) if (scopes.includes(def.scope) && matches(event, def.id, where)) return def.id as HotkeyId
  return null
}

/** 这次按键是不是这个动作的键（动作现在的任何一个键）。 */
export function isHotkey(event: KeyEventLike, id: HotkeyId, platform?: HotkeyPlatform): boolean {
  return matches(event, id, platform ?? currentPlatform())
}

/** 动作现在的键（第一个；用户改过的优先）；菜单项的 keys 和绘图工具的提示读它。没有键是 undefined。 */
export const hotkeyKeys = (id: HotkeyId): string | undefined => keysOf(id)[0]

/**
 * 动作现在的键写成 aria-keyshortcuts 的值（WAI-ARIA 1.2 aria-keyshortcuts：修饰键写 Control / Alt / Shift / Meta，几个键空格隔开），
 * 表里的 Mod 换成这个平台上真按的那个（macOS 是 Meta，别处是 Control）。没有键是 undefined。
 */
export const hotkeyAria = (id: HotkeyId, platform?: HotkeyPlatform): string | undefined => {
  const where = platform ?? currentPlatform()
  const keys = keysOf(id).map((keys) => formatHotkey(parsed(keys, where)))
  return keys.length > 0 ? keys.join(' ') : undefined
}

export function currentPlatform(): HotkeyPlatform {
  if (typeof navigator === 'undefined') return 'linux'
  const text = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase()
  return text.includes('mac') ? 'mac' : text.includes('win') ? 'windows' : 'linux'
}

const DISPLAY = { useSymbols: { modifiers: true, keys: false } } as const

/** 一个键拆成显示用的几块：macOS 上 ⌘⇧⌥⌃ 符号，别处 Ctrl / Shift / Alt 字样；按键名保持原样（Delete、F10）。 */
export const keyParts = (keys: string, platform?: HotkeyPlatform): string[] =>
  formatForDisplay(keys as HotkeyChord, { ...DISPLAY, platform: platform ?? currentPlatform(), parts: true })

/** 提示和无障碍文字里写的键，如 `Ctrl+Shift+S`、macOS 上 `⇧ ⌘ S`。 */
export const keysText = (keys: string, platform?: HotkeyPlatform): string =>
  formatForDisplay(keys as HotkeyChord, { ...DISPLAY, platform: platform ?? currentPlatform() })

/** 动作现在的键写成提示文字；没有键是空串。 */
export const hotkeyText = (id: HotkeyId, platform?: HotkeyPlatform): string => {
  const keys = hotkeyKeys(id)
  return keys ? keysText(keys, platform) : ''
}

/**
 * 录键器（@tanstack/hotkeys 的 HotkeyRecorder，按字符录）录到的键改成表里的写法，录下来的才跟表里的默认键比得上、按的时候认得出：
 * - macOS 上 Option 组出怪字符（Option+H 是 ˙）时，回退成物理键上的字母或数字（跟匹配时的回退一致）；
 * - 字符本身已经带着 Shift 的符号键（Shift+/ 是 ?）去掉 Shift，跟表里写 '?' 一致。
 */
export function recordedHotkey(
  hotkey: string,
  event: Pick<KeyEventLike, 'code'>,
  platform: HotkeyPlatform = currentPlatform(),
): string {
  const parsed = parseHotkey(hotkey as HotkeyChord, platform)
  if (parsed.code !== undefined) return hotkey
  const physical = /^Key([A-Z])$/.exec(event.code)?.[1] ?? /^Digit(\d)$/.exec(event.code)?.[1]
  let key = parsed.key
  if (physical && key.length === 1 && !/^[\x20-\x7e]$/.test(key)) key = physical
  const symbol = key.length === 1 && !/^[A-Za-z0-9]$/.test(key)
  if (!symbol) return normalizeHotkey({ ...parsed, key }, platform)
  return normalizeHotkey({ ...parsed, key, shift: false }, platform)
}
