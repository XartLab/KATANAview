// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/controls.tsx 的 Dropdown 改写，取自 28b5ede（2026-10-22）。
// 下拉：选项可以只给字符串（值和字样一样），也可以给 [值, 字样]；用 src/ui 的 Select。

import { Select } from '../../../../ui/Select'

export type DropdownOption = string | readonly [string, string]

export function Dropdown({
  value,
  options,
  onChange,
  label,
  width,
}: {
  value: string
  options: readonly DropdownOption[]
  onChange: (value: string) => void
  /** 读屏用的名字。 */
  label: string
  width?: number
}) {
  const pairs = options.map((option) => (typeof option === 'string' ? ([option, option] as const) : option))
  return <Select value={value} options={pairs} onValue={onChange} label={label} width={width ?? 112} />
}
