// SPDX-License-Identifier: AGPL-3.0-only
import { MarketHeatmap, type HeatmapItem, type MarketHeatmapLabels } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { Select } from '../../ui/Select'
import { formatValue, plainText } from '../format'
import type { TableRow } from '../table-rows'

type Choice = { label: string; field: string }

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * Treemap 件的画法：KatanaUI 的 MarketHeatmap（大小、颜色、分组三个下拉与「放大到某个板块」都在它里面）。
 * 目录的 schema 不变：sizes / colors 是「某一列」的选项，这里把每行折成 HeatmapItem；groups 有多个字段时在上面多放一个下拉选按哪一列分组
 * （MarketHeatmap 自己只认一个 group），选项里的「不分组」由它自带的「分组 / 平铺」开关管。
 * 颜色档宽取 limit 的三分之一（跟旧画法一样，两端各三档，默认 ±3%）。
 */
export function MarketHeat({
  rows,
  nameField,
  sizes,
  colors,
  groups,
  limit = 0.03,
  reason,
  onRow,
  cn = false,
}: {
  rows: readonly TableRow[]
  nameField: string
  sizes: readonly Choice[]
  colors: readonly Choice[]
  groups: readonly Choice[]
  limit?: number
  reason?: string | Problem | null
  onRow?: (row: TableRow) => void
  /** A 股的数据集（cn.*）：大小的数值（市值、成交额）写成万 / 亿。 */
  cn?: boolean
}) {
  const { t } = useLingui()
  const [group, setGroup] = useState(groups[0]?.field ?? '')
  const { items, byCode } = useMemo(() => {
    const byCode = new Map<string, TableRow>()
    const items: HeatmapItem[] = rows.map((row, index) => {
      const name = plainText(row[nameField]) || '—'
      const code = byCode.has(name) ? `${name} #${index}` : name
      byCode.set(code, row)
      const size: Record<string, number> = {}
      for (const choice of sizes) size[choice.field] = finite(row[choice.field]) ?? 0
      const value: Record<string, number | null> = {}
      for (const choice of colors) value[choice.field] = finite(row[choice.field])
      return { code, name, group: group ? plainText(row[group]) || undefined : undefined, size, value }
    })
    return { items, byCode }
  }, [rows, nameField, sizes, colors, group])
  if (rows.length === 0) return <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : '—'}</p>
  const percent = (value: number) => formatValue(value, 'percent').text
  const labels: MarketHeatmapLabels = {
    sizeBy: t`大小来自`,
    colorBy: t`颜色来自`,
    view: t`分组`,
    grouped: t`分组`,
    flat: t`不分组`,
    all: t`全部`,
    other: t`其他`,
    price: t`价格`,
    group: t`分组`,
    summary: { count: t`只数`, up: t`上涨`, down: t`下跌` },
    segment: (range) => t`隐藏 ${range} 的格子`,
    list: t`市场热图`,
    empty: t`没有数据`,
  }
  return (
    <div className="kc-an-heat">
      {groups.length > 1 && (
        <Select
          label={t`分组`}
          value={group}
          options={groups.map((item) => [item.field, item.label] as const)}
          onValue={setGroup}
        />
      )}
      <MarketHeatmap
        items={items}
        sizeBy={[
          ...sizes.map((item) => ({
            key: item.field,
            label: item.label,
            format: (value: number) => formatValue(value, 'compact', { cn }).text,
          })),
          { key: '', label: t`一样大`, equal: true },
        ]}
        colorBy={colors.map((item) => ({ key: item.field, label: item.label, format: percent, step: limit / 3 }))}
        labels={labels}
        defaultSizeBy={sizes[0]?.field}
        defaultColorBy={colors[0]?.field}
        defaultGrouped={groups.length > 0}
        onSelect={
          onRow
            ? (code) => {
                const row = byCode.get(code)
                if (row) onRow(row)
              }
            : undefined
        }
      />
    </div>
  )
}
