// SPDX-License-Identifier: AGPL-3.0-only
import { AttributionBars, type AttributionItem } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { formatValue, type ValueFormat } from '../format'

/** Attribution 件的画法：KatanaUI 的 AttributionBars（以 0 为中线的归因条，超过 maxItems 的折成「其他」）。数的写法跟目录的 format 一致。 */
export function AttributionChart({
  items,
  title,
  format = 'auto',
  maxItems,
  onPick,
}: {
  items: readonly AttributionItem[]
  title: string
  format?: ValueFormat
  maxItems?: number
  onPick?: (key: string) => void
}) {
  const { t } = useLingui()
  return (
    <AttributionBars
      items={items}
      title={title}
      label={title}
      formatValue={(value) => formatValue(value, format, { signed: true }).text}
      formatShare={(share) => `${(share * 100).toFixed(1)}%`}
      shareLabel={t`占比`}
      otherLabel={(folded) => t`其他 ${folded} 项`}
      heads={{ index: t`序`, item: t`项目`, value: t`数值`, share: t`占比` }}
      footer={{ count: t`${items.length} 项` }}
      actionLabels={{ group: t`操作`, table: t`看表`, exportCsv: t`导出 CSV`, fullscreen: t`全屏` }}
      maxItems={maxItems}
      onSelect={onPick}
    />
  )
}
