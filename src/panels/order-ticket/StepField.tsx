// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { IconButton } from '../../ui/IconButton'
import { TextInput } from '../../ui/TextInput'
import { stepDecimal } from '@katanaview/ui/quant/format'

// 下单面板的价格、数量框（#387 第三版对齐稿）：一个文本框 + 右边 − / +，按品种的最小价位或最小下单量走一格，不给用户设步长
// （用户 2026-10-18 评审：TradingView 数量框右边的「1 unit ▾」是换算读数，不是步长）。空框按 − / + 从参考价（最新价）起。
// 值是十进制字符串，不经 JS 数字（决策记录 0014）；合不合法、在不在价位上由 Gateway 校验。

export function StepField({
  label,
  value,
  onValue,
  step,
  base,
  placeholder,
  disabled,
}: {
  /** 读屏名，也是 − / + 的提示前缀。 */
  label: string
  value: string
  onValue: (value: string) => void
  step: string
  /** 空框时 − / + 从哪起；没有就不动。 */
  base: string | null
  placeholder?: string
  disabled?: boolean
}) {
  const { t } = useLingui()
  const nudge = (direction: 1 | -1) => {
    const next = stepDecimal(value, base, step, direction)
    if (next !== null) onValue(next)
  }
  return (
    <div className="kc-ot-field">
      <TextInput
        inputMode="decimal"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(event) => onValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault()
          nudge(event.key === 'ArrowUp' ? 1 : -1)
        }}
      />
      <IconButton label={t`${label}减一格`} disabled={disabled} onClick={() => nudge(-1)}>
        −
      </IconButton>
      <IconButton label={t`${label}加一格`} disabled={disabled} onClick={() => nudge(1)}>
        +
      </IconButton>
    </div>
  )
}
