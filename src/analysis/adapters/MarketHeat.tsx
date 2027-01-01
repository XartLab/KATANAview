// SPDX-License-Identifier: AGPL-3.0-only
import { useInBoardCell } from './board-cell'
import { useSize } from './use-size'
import { MarketHeatmap, type HeatmapItem, type MarketHeatmapLabels } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useCallback, useMemo, useState } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { Select } from '../../ui/Select'
import { formatValue, plainText } from '../format'
import type { TableRow } from '../table-rows'

type Choice = { label: string; field: string }

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * 每个「大小来自」各留自己最大的 count 块。换大小在 MarketHeatmap 里面，外面不知道选了哪个，
 * 所以把几份的并集交给它；一块不在某个指标的前 count 里，那个指标就记 0，它不画 0 的块。
 */
export function largest(items: HeatmapItem[], sizes: readonly Choice[], count: number): HeatmapItem[] {
  if (items.length <= count || sizes.length === 0) return items
  const tops = sizes.map(({ field }) => ({
    field,
    top: new Set([...items].sort((a, b) => (b.size[field] ?? 0) - (a.size[field] ?? 0)).slice(0, count)),
  }))
  return items
    .filter((item) => tops.some(({ top }) => top.has(item)))
    .map((item) => ({
      ...item,
      size: Object.fromEntries(tops.map(({ field, top }) => [field, top.has(item) ? (item.size[field] ?? 0) : 0])),
    }))
}

/** 一块写得下四个字的名称和涨跌要多大（px²，约 51 × 51）。 */
const CELL_AREA = 2600
/** 云图上面的两个下拉和下面的图例一共多高。 */
const CHROME_H = 100
/** 再小的格子也至少画几块。 */
const FEWEST = 12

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
  const [measure, room] = useSize<Element>()
  // 量格子，不量自己：自己的高随画几块变，拿它定画几块会来回跳。
  const host = useCallback(
    (node: HTMLDivElement | null) => measure(node && (node.closest('.kc-board-tile-body') ?? node)),
    [measure],
  )
  const inBoard = useInBoardCell()
  const { items, byCode } = useMemo(() => {
    const byCode = new Map<string, TableRow>()
    const items: HeatmapItem[] = rows.map((row, index) => {
      const name = plainText(row[nameField]) || '—'
      const code = byCode.has(name) ? `${name} #${index}` : name
      byCode.set(code, row)
      const size: Record<string, number> = {}
      for (const choice of sizes) size[choice.field] = finite(row[choice.field]) ?? 0
      const value: Record<string, number | null> = {}
      for (const choice of colors) {
        const share = finite(row[choice.field])
        // 图例只认「数 + 单位」，按百分数给它，不然 3% 写成 0.03。
        value[choice.field] = share === null ? null : share * 100
      }
      return { code, name, group: group ? plainText(row[group]) || undefined : undefined, size, value }
    })
    return { items, byCode }
  }, [rows, nameField, sizes, colors, group])
  if (rows.length === 0)
    return (
      <p className="kc-an-table-reason">
        <ReasonText reason={reason} />
      </p>
    )
  const percent = (value: number) => formatValue(value / 100, 'percent').text
  // 看板小格里几百个板块挤成碎块，一个名字都写不下：只画最大的几十个，格子放大就画得多。
  const fits = inBoard
    ? Math.max(FEWEST, Math.floor((room.width * (room.height - CHROME_H)) / CELL_AREA))
    : items.length
  const drawn = largest(items, sizes, fits)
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
    <div className={`kc-an-heat${fits < items.length ? ' is-top' : ''}`} ref={host}>
      {groups.length > 1 && (
        <Select
          label={t`分组`}
          value={group}
          options={groups.map((item) => [item.field, item.label] as const)}
          onValue={setGroup}
        />
      )}
      <MarketHeatmap
        items={drawn}
        sizeBy={[
          ...sizes.map((item) => ({
            key: item.field,
            label: item.label,
            format: (value: number) => formatValue(value, 'compact', { cn }).text,
          })),
          { key: '', label: t`一样大`, equal: true },
        ]}
        colorBy={colors.map((item) => ({
          key: item.field,
          label: item.label,
          format: percent,
          unit: '%',
          step: (limit * 100) / 3,
        }))}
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
      {fits < items.length && <p className="kc-an-heat-more">{t`最大的 ${fits} 个，共 ${items.length} 个`}</p>}
    </div>
  )
}
