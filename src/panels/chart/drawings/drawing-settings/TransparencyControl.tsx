// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/ImageDialog.tsx 的 TransparencySlider 改写，取自 28b5ede（2026-10-22）。
// 透明度 0–100：滑块加数字框，用 src/ui 的件（跟颜色面板的不透明度一个样子）。

import { Slider } from '../../../../ui/Slider'
import { NumberInput } from '../../../../ui/NumberInput'

export function TransparencyControl({
  value,
  onChange,
  label,
}: {
  value: number
  onChange: (value: number) => void
  label: string
}) {
  const set = (next: number) => onChange(Math.max(0, Math.min(100, Math.round(next))))
  return (
    <span className="kc-ds-transparency">
      <Slider value={value} min={0} max={100} onValue={set} label={label} />
      <NumberInput value={value} onValue={set} min={0} max={100} unit="%" size="sm" width={64} label={label} />
    </span>
  )
}
