// SPDX-License-Identifier: AGPL-3.0-only
import { editIntervalText } from './interval-input'

// 在图上敲的代码转成品种搜索以后，搜索框拿到焦点之前到图上的键（见 use-interval-input.ts）：
// 从转搜索开始到搜索框真正拿到焦点（或关掉）为止，所有键按顺序攒着，搜索框一拿到焦点就一起交给它，不靠时间窗口。
// 攒的键有四种下场：字和 Backspace 改搜索词；回车记下「敲过回车」（搜索框等结果出来再选中）；Esc 清空并取消（取消以后到的键记在 after 里，不丢）；
// 别的键（Ctrl 组合、方向键、Shift+B / Shift+S 这类快捷键）丢弃，既不当字，也不落到图上触发别的动作。

export type Relay = {
  text: string
  submit: boolean
  cancelled: boolean
  /** 取消（Esc）以后到的键：不丢，等搜索关掉后照「重新开始敲」处理。 */
  after: RelayKey[]
}
export type RelayKey = { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }

const plain = ({ key, shiftKey, altKey, ctrlKey, metaKey }: RelayKey): RelayKey => ({
  key,
  shiftKey,
  altKey,
  ctrlKey,
  metaKey,
})

export const startRelay = (text: string): Relay => ({ text, submit: false, cancelled: false, after: [] })

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph'])

/** 攒下一个键：relay 是新的状态；swallow 是这个键要不要拦下（preventDefault 且不再往外传）。 */
export function relayKey(relay: Relay, event: RelayKey): { relay: Relay; swallow: boolean } {
  if (MODIFIERS.has(event.key)) return { relay, swallow: false }
  if (relay.cancelled) return { relay: { ...relay, after: [...relay.after, plain(event)] }, swallow: true }
  if (event.key === 'Escape') return { relay: { text: '', submit: false, cancelled: true, after: [] }, swallow: true }
  if (event.altKey || event.ctrlKey || event.metaKey) return { relay, swallow: true }
  if (event.shiftKey && /^[bBsS]$/.test(event.key)) return { relay, swallow: true }
  if (event.key === 'Enter') return { relay: { ...relay, submit: true }, swallow: true }
  const next = editIntervalText(relay.text, event.key)
  return { relay: next === null ? relay : { text: next, submit: false, cancelled: false, after: [] }, swallow: true }
}
