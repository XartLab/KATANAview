// SPDX-License-Identifier: AGPL-3.0-only
import { ToggleGroup, ToggleGroupItem } from '@katana-ui/react'

// 组件卡 Controls · 分段切换。里面是 @katana-ui/react 的 ToggleGroup（Radix 底座，#1796）；外观照 OpenMarket，在包里。
// 原来是 ui.css 里的 .k-seg* 皮肤加 motion 的选中块。.k-seg / .k-seg-pill / .k-seg-text 留作钩子（面板里有按它们调的规则，对比度测试按它们找选中块）。

/** 分段切换：照 OpenMarket。默认是设置页样式（选中项亮底）；sm 是工具条样式（选中块跟着滑动）。 */
export function Segmented({
  value,
  options,
  onValue,
  size,
  label,
  disabled,
}: {
  value: string | null
  options: readonly (readonly [string, string])[]
  onValue: (value: string) => void
  size?: 'sm'
  label: string
  /** 选不了的项：id → 为什么（悬停显示）。 */
  disabled?: Readonly<Record<string, string>>
}) {
  return (
    <ToggleGroup
      className={`k-seg${size ? ` ${size}` : ''}`}
      variant={size ?? 'default'}
      value={value}
      onValueChange={onValue}
      aria-label={label}
      pillClassName="k-seg-pill"
      textClassName="k-seg-text"
    >
      {options.map(([id, text]) => (
        <ToggleGroupItem key={id} value={id} disabled={disabled?.[id] !== undefined} title={disabled?.[id]}>
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
