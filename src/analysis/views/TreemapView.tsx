// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { Select } from '../../ui/Select'
import { formatValue, plainText } from '../format'
import type { TableRow } from '../table-rows'
import { colorStep, layoutTreemap, TREEMAP_H, TREEMAP_W } from '../treemap'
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

const pct = (value: number, total: number) => `${(value / total) * 100}%`
/** 格子多小就不写字（排布单位的宽、高）。 */
const MIN_TEXT_W = 48
const MIN_TEXT_H = 28

/**
 * 市场热图（#443）：照 TradingView 股票市场热图。工具条上「大小来自」「颜色来自」「分组」三个下拉；一格一只票，
 * 颜色按涨跌分七档（跟涨跌配色走），格子够大写名字和数；点板块头下钻到那个板块，再点「返回」回到全部；底部色例。
 * 名字叫市场热图，跟订单簿的热力图不是一个东西。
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
  const steps = [-3, -2, -1, 0, 1, 2, 3]
  return (
    <figure className="kc-an-treemap">
      <div className="kc-an-treemap-bar">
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
      </div>
      <div className="kc-an-treemap-plot">
        {laid.map((block) => (
          <div key={block.name} className="kc-an-treemap-group">
            {group && drill === null && (
              <button
                type="button"
                className="kc-an-treemap-head"
                style={{
                  left: pct(block.x0, TREEMAP_W),
                  top: pct(block.y0, TREEMAP_H),
                  width: pct(block.x1 - block.x0, TREEMAP_W),
                }}
                onClick={() => setDrill(block.name)}
              >
                {block.name}
              </button>
            )}
            {block.cells.map((cell, i) => {
              const value = color ? cell.row[color] : undefined
              const step = colorStep(value, limit)
              const big = cell.x1 - cell.x0 >= MIN_TEXT_W && cell.y1 - cell.y0 >= MIN_TEXT_H
              const name = plainText(cell.row[nameField])
              const text = formatValue(value, 'percent').text
              return (
                <div
                  key={i}
                  className={`kc-an-treemap-cell is-step${step === null ? 'na' : step}${onRow ? ' is-link' : ''}`}
                  style={{
                    left: pct(cell.x0, TREEMAP_W),
                    top: pct(cell.y0, TREEMAP_H),
                    width: pct(cell.x1 - cell.x0, TREEMAP_W),
                    height: pct(cell.y1 - cell.y0, TREEMAP_H),
                  }}
                  title={`${name} ${text}`}
                  role={onRow ? 'button' : undefined}
                  tabIndex={onRow ? 0 : undefined}
                  aria-label={`${name} ${text}`}
                  onClick={onRow ? () => onRow(cell.row) : undefined}
                  onKeyDown={
                    onRow
                      ? (event) => {
                          if (event.key === 'Enter') onRow(cell.row)
                        }
                      : undefined
                  }
                >
                  {big && (
                    <>
                      <span className="kc-an-treemap-name">{name}</span>
                      <span className="kc-an-treemap-value">{text}</span>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        ))}
      </div>
      <ol className="kc-an-treemap-legend" aria-hidden="true">
        {steps.map((step) => (
          <li key={step} className={`is-step${step}`}>
            {formatValue((step / 3) * limit, 'percent', { digits: 0 }).text}
          </li>
        ))}
      </ol>
    </figure>
  )
}
