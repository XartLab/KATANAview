// SPDX-License-Identifier: AGPL-3.0-only
import { Slider as RangeInput } from '@katana-ui/react'

// 组件卡 Controls · 滑块。里面是 @katana-ui/react 的 Slider（Radix 底座，#1794）：凹槽轨 + 点阵填充 + 发光圆把手，拖动跟手，松手 settle 弹簧吸附到步进，键盘 ← →。
// 原来是 Base UI 的 Slider 加 ui.css 里的 .k-sl 皮肤。.k-sl 留作钩子（面板里有按它调宽度的规则）。
// 名字只放在真正的 slider（把手）上：Root 是没有 role 的 span，放 aria-label 读屏不读（ARIA in HTML：无 role 不许命名，2026-10-22 读）。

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
  /** 填充用实色，不用点阵进度条（下单面板：主会话评审第二版第 3 条）。 */
  plain?: boolean
  disabled?: boolean
}) {
  return (
    <RangeInput
      className={plain ? 'k-sl plain' : 'k-sl'}
      disabled={disabled}
      value={[value]}
      min={min}
      max={max}
      step={step ?? 1}
      thumbLabels={[label]}
      onValueChange={(next) => onValue(next[0])}
      onValueCommit={onCommit && ((next) => onCommit(next[0]))}
    />
  )
}
