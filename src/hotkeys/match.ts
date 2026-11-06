import { formatForDisplay, parseHotkey, matchesKeyboardEvent, type ParsedHotkey } from '@tanstack/hotkeys'
import { HOTKEYS, type HotkeyDef, type HotkeyId, type HotkeyScope } from './hotkey-table'

// 键盘事件 ↔ 快捷键表。匹配、Mod 的解析、macOS 上 Option 组出怪字符时回退到物理键、显示用的符号，都交给 @tanstack/hotkeys 的纯函数
// （只用这几个函数，不用它的全局管理器：监听仍然挂在各处原来挂的地方，只是判断改成查这张表）。
// 评估记录见 #239 的 PR：自己写要重做 Mod / 死键 / 隐含 Shift / 显示这几块，它们恰好也是设置窗口改键要用的。

/** 按键事件里这里用到的几项（浏览器的、React 的键盘事件和测试里手写的都行）。 */
export type KeyEventLike = Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>

export type HotkeyPlatform = 'mac' | 'windows' | 'linux'

const DEFS: readonly HotkeyDef[] = HOTKEYS
const BY_ID: ReadonlyMap<string, HotkeyDef> = new Map(DEFS.map((def) => [def.id, def]))

const parsedCache = new Map<string, ParsedHotkey>()
const parsed = (keys: string, platform: HotkeyPlatform): ParsedHotkey => {
  const cacheKey = `${platform}:${keys}`
  let value = parsedCache.get(cacheKey)
  if (!value) parsedCache.set(cacheKey, (value = parseHotkey(keys, platform)))
  return value
}

const matches = (event: KeyEventLike, def: HotkeyDef, platform: HotkeyPlatform) =>
  def.keys.some((keys) => matchesKeyboardEvent(event as KeyboardEvent, parsed(keys, platform), platform))

/** 这次按键在给定的范围里是哪个动作；不是表里的键是 null。同一范围内没有两个动作共用一个键（单测守着），所以结果唯一。 */
export function matchHotkey(
  event: KeyEventLike,
  scopes: readonly HotkeyScope[],
  platform?: HotkeyPlatform,
): HotkeyId | null {
  const where = platform ?? currentPlatform()
  for (const def of DEFS) if (scopes.includes(def.scope) && matches(event, def, where)) return def.id as HotkeyId
  return null
}

/** 这次按键是不是这个动作的键（动作所在范围内的任何一个默认键）。 */
export function isHotkey(event: KeyEventLike, id: HotkeyId, platform?: HotkeyPlatform): boolean {
  const def = BY_ID.get(id)
  return def !== undefined && matches(event, def, platform ?? currentPlatform())
}

/** 动作的默认键（第一个）；菜单项的 keys 和绘图工具的 hotkey 读它。没有默认键是 undefined。 */
export const hotkeyKeys = (id: HotkeyId): string | undefined => BY_ID.get(id)?.keys[0]

// 键的显示留在这一层：组件库里的快捷键方块用的是它自己那份（packages/ui/src/keys-format.ts），
// 内核不许反过来依赖前端包（.dependency-cruiser.cjs 的 app-hotkeys-not-ui）。改显示规则时两处一起改。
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

/** 动作的默认键写成提示文字；没有默认键是空串。 */
export const hotkeyText = (id: HotkeyId, platform?: HotkeyPlatform): string => {
  const keys = hotkeyKeys(id)
  return keys ? keysText(keys, platform) : ''
}
