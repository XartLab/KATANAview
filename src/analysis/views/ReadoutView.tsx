// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { StaleNote } from '../../ui/StaleNote'
import type { Formatted } from '../format'

/** 读数：小字标题，下面是数（照统计面板头部的写法）；百分比按正负上色。lg 是一个组件里最要紧的那个数。取不到时写原因；停住的（最后一次的值）在读数下面写停在什么时候和原因。 */
export function ReadoutView({
  label,
  value,
  size = 'sm',
  cite,
}: {
  label: string
  value: Formatted
  size?: 'sm' | 'lg'
  /** 数下面一行的来源角标。 */
  cite?: ReactNode
}) {
  return (
    <div className={`kc-an-readout is-${size}`}>
      <span className="kc-an-readout-label">{label}</span>
      <span
        className={`kc-an-readout-value${value.tone ? ` is-${value.tone}` : ''}${value.unavailable ? ' is-unavailable' : ''}`}
      >
        {value.text}
      </span>
      {value.stale && <StaleNote className="is-inline" at={value.stale.at} reason={value.stale.reason} />}
      {cite && <div className="kc-an-readout-cite">{cite}</div>}
    </div>
  )
}
