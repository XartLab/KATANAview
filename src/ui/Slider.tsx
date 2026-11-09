// SPDX-License-Identifier: AGPL-3.0-only
import { Slider as BaseSlider } from '@base-ui/react/slider'

// 组件卡 Controls · 滑块（交互与无障碍走 Base UI）。外观是卡上的皮肤（ui.css）。
// 名字只放在真正的 range 输入（Thumb）上：Control 是没有 role 的 div，放 aria-label 读屏不读（ARIA in HTML：div 无 role 不许命名，2026-10-22 读）。

/** onValue 拖动时每一步都调；onCommit 松手（或键盘改完一步）时调，存东西放在这里。 */
export function Slider({
  value,
  min,
  max,
  step,
  onValue,
  onCommit,
  label,
  plain,
  disabled,
}: {
  value: number
  min: number
  max: number
  step?: number
  onValue: (value: number) => void
  onCommit?: (value: number) => void
  label: string
  /** 填充用实色，不用点阵进度条（下单面板：主会话评审第二版第 3 条，点阵进度条在组件卡里没有说明它表示什么）。 */
  plain?: boolean
  disabled?: boolean
}) {
  return (
    <BaseSlider.Root
      className={plain ? 'k-sl plain' : 'k-sl'}
      disabled={disabled}
      value={value}
      min={min}
      max={max}
      step={step ?? 1}
      onValueChange={(next) => onValue(Array.isArray(next) ? next[0] : next)}
      onValueCommitted={onCommit && ((next) => onCommit(Array.isArray(next) ? next[0] : next))}
    >
      <BaseSlider.Control className="k-sl">
        <BaseSlider.Track className="k-sl-track">
          <BaseSlider.Indicator className="k-sl-fill" />
          <BaseSlider.Thumb className="k-sl-thumb" aria-label={label} />
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  )
}
