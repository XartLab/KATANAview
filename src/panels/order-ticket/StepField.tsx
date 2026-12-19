// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { DecimalField } from '@katana-ui/react/quant'
import { ArrowLeftRight } from 'lucide-react'
import { IconButton } from '../../ui/IconButton'

// 下单面板的价格、数量框（#387 第三版对齐稿）：框、− / +、方向键与步进逻辑都在 @katana-ui/react 的 DecimalField（#1955），
// 这里只是薄适配层，把翻译后的按钮文字传进去：包里不带语言。按品种的最小价位或最小下单量走一格，不给用户设步长
// （用户 2026-10-18 评审：TradingView 数量框右边的「1 unit ▾」是换算读数，不是步长）。空框按 − / + 从参考价（最新价）起。
// 值是十进制字符串，不经 JS 数字（决策记录 0014）；合不合法、在不在价位上由 Gateway 校验。
// 给了 readout 就在框里右边写另一种读数（「卖一 +268」、换算后的价），再给 onFlip 框后面多一个 ⇄，换主输入（照 TradingView 新版下单面板）。

export function StepField({
  label,
  value,
  onValue,
  step,
  base,
  placeholder,
  disabled,
  readout,
  onFlip,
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
  readout?: string | null
  onFlip?: () => void
}) {
  const { t } = useLingui()
  return (
    <div className="kc-ot-field">
      <DecimalField
        label={label}
        value={value}
        onValue={onValue}
        step={step}
        base={base}
        placeholder={placeholder}
        disabled={disabled}
        unit={readout ?? undefined}
        buttons={{ decrease: t`${label}减一格`, increase: t`${label}加一格` }}
      />
      {onFlip && (
        <IconButton label={t`${label}：换主输入`} className="kc-ot-flip" disabled={disabled} onClick={onFlip}>
          <ArrowLeftRight aria-hidden="true" />
        </IconButton>
      )}
    </div>
  )
}
