// SPDX-License-Identifier: AGPL-3.0-only
import { Cluster, Lcd, Stack } from '@katana-ui/react'
import type { ReactNode } from 'react'
import { StaleNote } from '../../ui/StaleNote'
import type { Formatted } from '../format'
import { useGroupReasons } from '../views/reason-group'

/**
 * Readout 件的组件卡画法（display: lcd，#669）：KatanaUI 的 Lcd（组件卡 LCDReadout）。读数窗：点阵小标签在上，LCD 数字在中，一行小字在下。
 * 卡的规则：一格只放一个数（要对比就再放一个）；没有数据写「—」不写 0。数取不到时数那里是「—」，原因写在下面那行小字里。
 * 颜色：带正负的数按涨跌（formatValue 给的 tone），否则中性。来源角标跟在读数窗右边。
 * 停住的值（决策记录 0037）：数还是最后一次的，读数窗下面一行写「停在 14:32 · 原因」，跟默认的读数卡同一个 StaleNote，不把旧数当现价。
 */
export function LcdFigure({
  label,
  shown,
  present,
  note,
  cite,
}: {
  label: string
  /** 已按 format 写好的数（取不到时是原因）。 */
  shown: Formatted
  /** 有没有数：没到、取不到、不是有限数都是没有。 */
  present: boolean
  note?: string
  cite?: ReactNode
}) {
  // 取不到的原因写在读数窗下面那行小字里；在一排读数里交给这一排写一次（views/reason-group.ts）。
  const grouped = useGroupReasons(shown.unavailable ? [shown.text] : [])
  const figure = (
    <Cluster gap="space-1" align="end">
      <Lcd
        label={label}
        value={present ? shown.text : null}
        tone={shown.tone ?? 'neutral'}
        note={shown.unavailable ? (grouped ? undefined : shown.text) : note}
      />
      {cite}
    </Cluster>
  )
  if (!shown.stale) return figure
  return (
    <Stack gap="space-1">
      {figure}
      <StaleNote className="is-inline" at={shown.stale.at} reason={shown.stale.reason} />
    </Stack>
  )
}
