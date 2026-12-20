// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { canonicalFrame, FRAME_LIMITS, frameId, frameLabel, type FrameUnit } from '@katanaview/market/frames'
import { translateText } from '../../../i18n/translate-message'

// 图上直接敲数字改周期时，「改周期」小框里写的那串字的文法（#225 PR 4，6.12）。
//
// 行为出处（只参考行为，不抄代码）：
// - TradingView：在图上敲数字（分钟）或逗号，开「Change Interval」小框；不带单位的数字是分钟，最大 1440
//   （2026-10-15 读自 br.tradingview.com/support/solutions/43000747934 与图表库文档 Featuresets 的
//   show_interval_dialog_on_key_press：「Opens the Change Interval dialog when users type digits or press the comma key」）。
//   小框里能不能直接带单位 TradingView 的文档没写（待核对），带单位的写法是用户 2026-10-15 在 #225 里定的：
//   `s` 秒、`m` 分、`h` 时、`d` 日、`w` 周、`M`（大写）月；s h d w 不分大小写，月必须大写，跟分钟的小写 m 区分。
// - 各单位的上限与等价写法同周期面板的自定义（packages/market/src/frames.ts 的 canonicalFrame）：60 分 → 1 小时，1440 分 → 1 日。

/** 不带单位的数字（分钟）最大多少，照 TradingView。 */
export const MAX_BARE_MINUTES = 1440

export type IntervalInput = { ok: true; id: string; label: string } | { ok: false; reason: string }

const SUFFIX_UNITS: ReadonlyMap<string, FrameUnit> = new Map([
  ['s', 'S'],
  ['S', 'S'],
  ['m', 'M'],
  ['h', 'H'],
  ['H', 'H'],
  ['d', 'D'],
  ['D', 'D'],
  ['w', 'W'],
  ['W', 'W'],
  ['M', 'MN'],
])
const unitName = (unit: FrameUnit): string =>
  ({ S: t`秒`, M: t`分钟`, H: t`小时`, D: t`日`, W: t`周`, MN: t`月` })[unit]
const grammar = () => t`例如 7、45s、3h、2w、6M`

/** 一串字解析成周期：成功给规范的周期 id（60 → H1，1440 → D）和写给人看的名字，失败给原因（空串也给）。 */
export function parseIntervalInput(text: string): IntervalInput {
  const raw = text.trim()
  if (raw === '') return { ok: false, reason: t`先输入周期，${grammar()}` }
  const match = /^(\d+)\s*([^\d\s]*)$/.exec(raw)
  if (!match) return { ok: false, reason: t`只能写数字加一个单位，${grammar()}` }
  const digits = match[1]!
  const suffix = match[2]!
  const unit = suffix === '' ? 'M' : SUFFIX_UNITS.get(suffix)
  if (!unit) return { ok: false, reason: t`不认识的单位 ${suffix}：s 秒、m 分、h 时、d 日、w 周、M（大写）月` }
  const n = Number(digits)
  if (!Number.isSafeInteger(n) || n < 1) return { ok: false, reason: n === 0 ? t`周期要大于 0` : t`数字太大` }
  if (suffix === '' && n > MAX_BARE_MINUTES)
    return { ok: false, reason: t`不带单位的数字是分钟，最大 ${MAX_BARE_MINUTES}` }
  const frame = canonicalFrame(unit, n)
  if (!frame) {
    const limit = unit === 'M' ? MAX_BARE_MINUTES : FRAME_LIMITS[unit]
    return { ok: false, reason: t`${unitName(unit)}最大 ${limit}` }
  }
  const id = frameId(frame)
  return { ok: true, id, label: translateText(frameLabel(id)) }
}

/** 框还没拿到焦点时到的键怎么改框里的字：数字、字母接在后面，Backspace 去掉最后一个；别的键不管（null）。 */
export function editIntervalText(text: string, key: string): string | null {
  if (/^[0-9a-zA-Z]$/.test(key)) return text + key
  return key === 'Backspace' ? text.slice(0, -1) : null
}
