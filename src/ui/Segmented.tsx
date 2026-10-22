// SPDX-License-Identifier: AGPL-3.0-only
import { motion } from 'motion/react'
import { useId } from 'react'
import { snappy } from '../styles/motion'

// 组件卡 Controls · 分段切换。外观是卡上的皮肤（ui.css）。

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
  const layoutId = useId()
  return (
    <span className={`k-seg${size ? ` ${size}` : ''}`} role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button
          type="button"
          key={id}
          aria-pressed={value === id}
          disabled={disabled?.[id] !== undefined}
          title={disabled?.[id]}
          onClick={() => onValue(id)}
        >
          {size === 'sm' && value === id && (
            <motion.span className="k-seg-pill" layoutId={layoutId} transition={snappy} />
          )}
          <span className="k-seg-text">{text}</span>
        </button>
      ))}
    </span>
  )
}
