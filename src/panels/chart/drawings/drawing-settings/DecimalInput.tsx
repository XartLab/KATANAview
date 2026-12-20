// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/controls.tsx 的 DecimalInput 改写，取自 28b5ede（2026-10-22）。
// 小数框：用点号和固定小数位写（type=number 会跟系统地区走，写成「25,00」）；digits 不给就是原样的数（0.382）。
// 照抄：写错的字在提交时退回原值。改动：OpenTrader 每次 change 都提交，这里失焦或回车才提交，边写边改会让图上的线乱跳。

import { useState } from 'react'
import { TextInput } from '../../../../ui/TextInput'

export function DecimalInput({
  value,
  digits,
  onCommit,
  label,
  width = 96,
  disabled,
}: {
  value: number
  digits?: number
  onCommit: (value: number) => void
  label: string
  width?: number
  disabled?: boolean
}) {
  const text = digits == null ? String(value) : value.toFixed(digits)
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    setDraft(null)
    const parsed = Number.parseFloat(draft)
    if (Number.isFinite(parsed) && parsed !== value) onCommit(parsed)
  }
  return (
    <TextInput
      inputMode="decimal"
      size="sm"
      aria-label={label}
      disabled={disabled}
      value={draft ?? text}
      style={{ width }}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
      }}
    />
  )
}
