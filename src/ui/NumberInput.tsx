// SPDX-License-Identifier: AGPL-3.0-only
import { Minus, Plus } from 'lucide-react'
import { useState } from 'react'

// 组件卡 Controls · 数字框。外观是卡上的皮肤（ui.css）。

/** 数字框：照 OpenMarket custom-number-input，值 + 单位 + − / + 步进。只在值合法时回调，空串不回调。 */
export function NumberInput({
  value,
  onValue,
  unit,
  min,
  max,
  step = 1,
  size,
  width = 96,
  label,
  invalid,
}: {
  value: number
  onValue: (value: number) => void
  unit?: string
  min?: number
  max?: number
  step?: number
  size?: 'sm'
  width?: number
  label?: string
  invalid?: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const clamp = (next: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, next))
  const nudge = (direction: 1 | -1) => {
    setDraft(null)
    onValue(clamp(Number((value + direction * step).toFixed(10))))
  }
  return (
    <span className={`k-num${size ? ` ${size}` : ''}${invalid ? ' err' : ''}`} style={{ width: width + 60 }}>
      <input
        inputMode="decimal"
        aria-label={label}
        value={draft ?? String(value)}
        onChange={(event) => {
          setDraft(event.target.value)
          const next = Number(event.target.value)
          if (event.target.value.trim() !== '' && Number.isFinite(next)) onValue(next)
        }}
        onBlur={() => setDraft(null)}
      />
      {unit && <span className="k-unit">{unit}</span>}
      <button
        type="button"
        aria-label={label ? `${label}减` : '减'}
        disabled={min !== undefined && value <= min}
        onClick={() => nudge(-1)}
      >
        <Minus />
      </button>
      <button
        type="button"
        aria-label={label ? `${label}加` : '加'}
        disabled={max !== undefined && value >= max}
        onClick={() => nudge(1)}
      >
        <Plus />
      </button>
    </span>
  )
}
