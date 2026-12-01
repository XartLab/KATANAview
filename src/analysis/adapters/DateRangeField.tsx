// SPDX-License-Identifier: AGPL-3.0-only
import { DateRangePicker, type DateRange, type DateRangeLabels } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { formatDate } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'

/** 值是 { start, end }（YYYY-MM-DD）或没选；别的形状当没选。 */
export const asRange = (value: unknown): DateRange | null => {
  const range = value as { start?: unknown; end?: unknown } | null
  return range && typeof range.start === 'string' && typeof range.end === 'string'
    ? { start: range.start, end: range.end }
    : null
}

/** DateRange 件的画法：KatanaUI 的 DateRangePicker。选好的区间交给 onValue，由目录写进 /params（跟 NumberInput 一样）。 */
export function DateRangeField({
  value,
  onValue,
  min,
  max,
}: {
  value: DateRange | null
  onValue: (range: DateRange) => void
  min?: string
  max?: string
}) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  // 「今天」按显示时区的日历，挂上时取一次（渲染里不取时间）。
  const [now] = useState(() => Date.now())
  const labels: DateRangeLabels = {
    start: t`开始日期`,
    end: t`结束日期`,
    pickRange: t`选日期区间`,
    calendar: t`日历`,
    previousMonth: t`上个月`,
    nextMonth: t`下个月`,
    presets: t`快捷区间`,
    preset: { today: t`今天`, week: t`本周`, month: t`本月`, ytd: t`今年以来` },
    custom: t`自定义`,
  }
  return (
    <DateRangePicker
      value={value}
      onValue={onValue}
      today={formatDate(now, zone)}
      weekStart="mon"
      min={min}
      max={max}
      labels={labels}
      locale={i18n.locale}
    />
  )
}
