// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Select } from '../../ui/Select'
import { Slider } from '../../ui/Slider'
import { PCT_STOPS } from '../kit/order/order-ticket-qty'
import { StepField } from './StepField'

// 数量一行（#1044，#387 第二刀）：标签就是单位下拉（张 / 币 / 名义价值 / 保证金，照 TradingView 实看），下面是数量框，
// 框下一行小字写实际会下多少（换算后向下取整到最小下单量），最下面是 5 档百分比滑块（0 / 25 / 50 / 75 / 100%，刻度画在轨道下）和百分比读数。
// 换算和取整都在 kit/order-ticket-qty.ts；这里只摆控件。

export function QtyBlock({
  unit,
  units,
  onUnit,
  typed,
  onTyped,
  step,
  base,
  placeholder,
  hint,
  pct,
  onPct,
  pctLabel,
}: {
  unit: string
  /** 单位下拉的选项：[id, 显示名]。 */
  units: readonly (readonly [string, string])[]
  onUnit: (unit: string) => void
  typed: string
  onTyped: (value: string) => void
  step: string
  base: string | null
  placeholder: string
  /** 框下的小字：实际会下的数量，或换算不了的原因。 */
  hint: string | null
  /** 数量占可用额的百分比（可以落在档位之间）；算不出是 null，滑块灰着。 */
  pct: number | null
  /** 拖滑块：百分比 → 填进当前单位的数量。 */
  onPct: (pct: number) => void
  /** 滑块的读屏名：开仓是占可用保证金、平仓是占仓位。 */
  pctLabel: string
}) {
  const { t } = useLingui()
  return (
    <div className="kc-ot-block">
      <div className="kc-ot-qty-head">
        <span className="kc-ot-label">{t`数量`}</span>
        <Select label={t`数量单位`} value={unit} options={units} onValue={onUnit} />
      </div>
      <StepField label={t`数量`} value={typed} onValue={onTyped} step={step} base={base} placeholder={placeholder} />
      {hint !== null && <p className="kc-ot-hint kc-ot-qty-hint">{hint}</p>}
      <div className="kc-ot-pct">
        <div className="kc-ot-pct-track">
          <Slider
            plain
            label={pctLabel}
            value={Math.min(100, Math.max(0, pct ?? 0))}
            min={0}
            max={100}
            step={PCT_STOPS[1] - PCT_STOPS[0]}
            disabled={pct === null}
            onValue={onPct}
          />
          <div className="kc-ot-pct-ticks">
            {PCT_STOPS.map((stop) => (
              <button
                key={stop}
                type="button"
                className="kc-ot-pct-tick"
                aria-pressed={pct !== null && Math.round(pct) === stop}
                disabled={pct === null}
                onClick={() => onPct(stop)}
              >
                {stop}%
              </button>
            ))}
          </div>
        </div>
        <span className="kc-ot-pct-read" aria-label={t`百分比读数`}>
          {pct === null ? '—' : `${Math.round(pct)}%`}
        </span>
      </div>
    </div>
  )
}
