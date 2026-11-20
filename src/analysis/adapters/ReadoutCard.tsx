// SPDX-License-Identifier: AGPL-3.0-only
import { MetricCard } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { StaleNote } from '../../ui/StaleNote'
import type { Formatted } from '../format'

/**
 * Readout 件的画法：KatanaUI 的 MetricCard（只给标题与数，不给走势与变化）。涨跌色、取不到写原因、
 * lg 的大号读数靠外层的类名（样式在 styles/analysis.css）；来源角标放在卡片脚注，停住的说明放在更新时间一栏。
 */
export function ReadoutCard({
  label,
  value,
  size = 'sm',
  cite,
}: {
  label: string
  value: Formatted
  size?: 'sm' | 'lg'
  cite?: ReactNode
}) {
  const { t } = useLingui()
  const tone = value.unavailable ? ' is-unavailable' : value.tone ? ` is-${value.tone}` : ''
  return (
    <MetricCard
      className={`kc-an-readout is-${size}${tone}`}
      title={label}
      value={value.text}
      rangeLabel={t`区间`}
      sparkLabel={t`走势`}
      source={cite}
      updatedAt={value.stale && <StaleNote className="is-inline" at={value.stale.at} reason={value.stale.reason} />}
    />
  )
}
