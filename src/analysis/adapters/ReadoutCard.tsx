// SPDX-License-Identifier: AGPL-3.0-only
import { useEmphasis } from '@katana-ui/react'
import { MetricCard } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { StaleNote } from '../../ui/StaleNote'
import type { Formatted } from '../format'
import { useGroupReasons } from '../views/reason-group'
import { ReasonLine } from '../views/ReasonGroup'
import { useInBoardCell } from './board-cell'

/**
 * Readout 件的画法：KatanaUI 的 MetricCard（只给标题与数，不给走势与变化）。涨跌色、取不到时数写「—」原因写在卡脚
 * （在一排读数里交给这一排，同一条只写一次，见 views/reason-group.ts）、
 * lg 的大号读数靠外层的类名（样式在 styles/analysis.css）；来源角标放在卡片脚注，停住的说明放在更新时间一栏。
 * 看板里大字档只给报头（决策记录 0059）：分量不是 hero 的格子里，写了 lg 的读数压到 title 档（`is-title`）；单开的面板照写的画。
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
  const emphasis = useEmphasis()
  const inBoard = useInBoardCell()
  const level = size === 'lg' && inBoard && emphasis !== 'hero' ? 'title' : size
  const tone = value.unavailable ? ' is-unavailable' : value.tone ? ` is-${value.tone}` : ''
  // 取不到时 value.text 是原因（formatValue 的约定）：原因不当成数写，数的位置是「—」。
  const reasons = value.unavailable ? [value.text] : []
  const grouped = useGroupReasons(reasons)
  return (
    <MetricCard
      className={`kc-an-readout is-${level}${tone}`}
      title={label}
      value={value.unavailable ? '—' : value.text}
      rangeLabel={t`区间`}
      sparkLabel={t`走势`}
      source={cite}
      updatedAt={
        (value.stale || !grouped) && (
          <>
            {!grouped && <ReasonLine reasons={reasons} />}
            {value.stale && <StaleNote className="is-inline" at={value.stale.at} reason={value.stale.reason} />}
          </>
        )
      }
    />
  )
}
