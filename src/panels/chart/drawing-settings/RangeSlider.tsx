// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/visibility-tab.tsx 的 RangeSlider 改写，取自 28b5ede（2026-10-22）。
// 可见性页的双滑块：两个圆钮夹出一段（from ≤ to），拖的时候数字框跟着（onInput），松手才存（onCommit）。
// OpenTrader 自己写了指针拖动；这里用 @katana-ui/react 的滑块（Radix 底座，键盘、读屏都有；两个把手时不做跟手，按步进走）。关着（行没勾）时灰掉、不响应。

import { Slider } from '@katana-ui/react'

export function RangeSlider({
  min,
  max,
  from,
  to,
  disabled,
  onInput,
  onCommit,
  fromLabel,
  toLabel,
}: {
  min: number
  max: number
  from: number
  to: number
  disabled?: boolean
  onInput: (from: number, to: number) => void
  onCommit: (from: number, to: number) => void
  fromLabel: string
  toLabel: string
}) {
  return (
    <Slider
      className="k-sl kc-ds-range"
      value={[from, to]}
      min={min}
      max={max}
      step={1}
      disabled={disabled}
      thumbLabels={[fromLabel, toLabel]}
      onValueChange={(next) => onInput(next[0], next[1])}
      onValueCommit={(next) => onCommit(next[0], next[1])}
    />
  )
}
