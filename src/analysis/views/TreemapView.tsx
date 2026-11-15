// SPDX-License-Identifier: AGPL-3.0-only
import { Treemap } from '@katana-ui/react'
import { useState } from 'react'
import { Select } from '../../ui/Select'
import { formatValue, plainText } from '../format'
import type { TableRow } from '../table-rows'
import { layoutTreemap } from '../treemap'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'

export type TreemapChoice = { label: string; field: string }
export type TreemapLabels = {
  size: string
  color: string
  group: string
  sameSize: string
  noGroup: string
  back: string
}

/**
 * 市场热图（#443）：照 TradingView 股票市场热图。工具条上「大小来自」「颜色来自」「分组」三个下拉；一格一只票，
 * 颜色按涨跌分七档（跟涨跌配色走），格子够大写名字和数；点板块头下钻到那个板块，再点「返回」回到全部；底部色例。
 * 名字叫市场热图，跟订单簿的热力图不是一个东西。画法在 @katana-ui/react 的 Treemap（#1884 提进去），这里管三个下拉、下钻的状态与表格行。
 */
export function TreemapView({
  rows,
  nameField,
  sizes,
  colors,
  groups,
  labels,
  limit = 0.03,
  reason,
  onRow,
}: {
  rows: readonly TableRow[]
  nameField: string
  /** 「大小来自」的选项；第一项是默认，另有「一样大」。 */
  sizes: readonly TreemapChoice[]
  colors: readonly TreemapChoice[]
  groups: readonly TreemapChoice[]
  labels: TreemapLabels
  /** 色例两端是多少（小数）。 */
  limit?: number
  reason?: string | Problem | null
  onRow?: (row: TableRow) => void
}) {
  const [size, setSize] = useState(sizes[0]?.field ?? '')
  const [color, setColor] = useState(colors[0]?.field ?? '')
  const [group, setGroup] = useState(groups[0]?.field ?? '')
  const [drill, setDrill] = useState<string | null>(null)
  if (rows.length === 0) return <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : '—'}</p>
  const shown = drill !== null && group ? rows.filter((row) => (plainText(row[group]) || '—') === drill) : rows
  const laid = layoutTreemap(shown, size || null, drill !== null ? null : group || null)
  return (
    <Treemap
      blocks={laid}
      heads={group !== '' && drill === null}
      limit={limit}
      describe={(row) => {
        const value = color ? row[color] : undefined
        return {
          name: plainText(row[nameField]),
          text: formatValue(value, 'percent').text,
          change: typeof value === 'number' ? value : null,
        }
      }}
      legendText={(step) => formatValue((step / 3) * limit, 'percent', { digits: 0 }).text}
      onGroup={setDrill}
      onItem={onRow}
      classes={{
        root: 'kc-an-treemap',
        bar: 'kc-an-treemap-bar',
        plot: 'kc-an-treemap-plot',
        head: 'kc-an-treemap-head',
        cell: 'kc-an-treemap-cell',
        name: 'kc-an-treemap-name',
        value: 'kc-an-treemap-value',
        legend: 'kc-an-treemap-legend',
      }}
      toolbar={
        <>
          <Select
            label={labels.size}
            value={size}
            options={[...sizes.map((item) => [item.field, item.label] as const), ['', labels.sameSize] as const]}
            onValue={setSize}
          />
          <Select
            label={labels.color}
            value={color}
            options={colors.map((item) => [item.field, item.label] as const)}
            onValue={setColor}
          />
          <Select
            label={labels.group}
            value={group}
            options={[...groups.map((item) => [item.field, item.label] as const), ['', labels.noGroup] as const]}
            onValue={(next) => {
              setGroup(next)
              setDrill(null)
            }}
          />
          {drill !== null && (
            <button type="button" className="kc-an-pill" onClick={() => setDrill(null)}>
              {labels.back}
            </button>
          )}
        </>
      }
    />
  )
}
