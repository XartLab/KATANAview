// SPDX-License-Identifier: AGPL-3.0-only
import { HorizonChart, HorizonLegend } from '@katana-ui/react/quant'
import { clockOf } from '@katanaview/market/cn-board-intraday'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type ReactNode } from 'react'
import { Segmented } from '../../ui/Segmented'
import { bandAnswers, bandRows, isAfternoon, NOON, sortBands, type BandRow, type BandSort } from '../board-bands-model'
import { clockOfMinute, type Line, type Metric } from '../board-rotation-model'

// 板块盘中轮动的「地平带」画法（#3117）：一个板块一行，09:30–15:00 从左到右，颜色越深越强。20 条线叠一张图认不出谁是谁，分成行就认得出。
// 三段：图上方是这一刻最强与最弱（扫到哪一分钟就是哪一分钟的）、中间是 KatanaUI 的 HorizonChart、图下是三组答案（午后翻红、冲高回落、探底回升），点了选中那一行。
// 交互参照 Arc 的 Horizon chart 与 Activity terrain 页面（uiarc.dev，Pro，2026-12-24 在浏览器里看的，没取代码）。

/** 一行的高（px）：格子高、行少（只看流入）时撑开，下面的答案不跟着上下跳；矮时不小于能看出两三档带的高，再矮就滚动。待定：在 620px 高的格子里看图定的（#3117）。 */
const ROW_MIN = 14
const ROW_MAX = 48
const ROW_GAP = 2
const ROW_STACKED = 18

export function BoardBandsView({
  lines,
  metric,
  height,
  cursor,
  until,
  lastM,
  onCursor,
  show,
  onPick,
}: {
  lines: readonly Line[]
  metric: Metric
  /** 行区能用的高（px）；null 是格子窄、整块往下排，行高用固定的。 */
  height: number | null
  cursor: number | null
  /** 只画到哪一分钟（重放）；平时是最后一份快照的分钟。 */
  until: number
  lastM: number
  onCursor: (m: number | null) => void
  show: (value: number | null) => string
  onPick?: (name: string) => void
}) {
  const { t } = useLingui()
  const [sort, setSort] = useState<BandSort>('now')
  const [bandCount, setBandCount] = useState('3')
  const end = Math.round(until)
  const bands = useMemo(() => bandRows(lines, metric, end), [lines, metric, end])
  const sorted = useMemo(() => sortBands(bands, sort), [bands, sort])
  const answers = useMemo(() => bandAnswers(bands), [bands])
  // 满刻度按全天算：重放时刻度不跟着变，前后同一种颜色是同一个数。
  const max = useMemo(
    () => Math.max(0, ...bandRows(lines, metric, lastM).flatMap((row) => [row.turns.high, -row.turns.low])),
    [lines, metric, lastM],
  )
  const at = cursor === null ? end : Math.min(end, Math.round(cursor))
  const ranked = useMemo(
    () =>
      bands
        .flatMap((row) => {
          const value = row.values[at]
          return value === null || value === undefined ? [] : [{ name: row.line.name, value }]
        })
        .sort((a, b) => b.value - a.value),
    [bands, at],
  )
  const flow = metric === 'flow'
  const rowHeight =
    height === null
      ? ROW_STACKED
      : Math.max(ROW_MIN, Math.min(ROW_MAX, Math.floor(height / Math.max(1, sorted.length)) - ROW_GAP))
  const strongest = ranked[0]
  const weakest = ranked.at(-1)

  const head = (label: string, item: { name: string; value: number } | undefined) => (
    <div className="kc-bb-read">
      <span className="kc-bb-read-label">{label}</span>
      <span className="kc-bb-read-name">{item?.name ?? '—'}</span>
      <span className={`kc-bb-read-value ${!item || item.value === 0 ? '' : item.value > 0 ? 'is-up' : 'is-down'}`}>
        {show(item?.value ?? null)}
      </span>
    </div>
  )
  const group = (title: string, rows: readonly BandRow[], detail: (row: BandRow) => ReactNode, none: string) => (
    <div className="kc-bb-group">
      <h4>{title}</h4>
      {rows.length === 0 ? (
        <p>{none}</p>
      ) : (
        <ul>
          {rows.map((row) => (
            <li key={row.line.code}>
              <button type="button" onClick={() => onPick?.(row.line.name)} aria-pressed={row.line.pinned}>
                <span>{row.line.name}</span>
                <span className="kc-bb-detail">{detail(row)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )

  return (
    <div className="kc-bb">
      <div className="kc-bb-head">
        {head(flow ? t`流入最多` : t`涨得最多`, strongest)}
        {head(flow ? t`流出最多` : t`跌得最多`, weakest)}
        <span className="kc-br-spacer" />
        <Segmented
          size="sm"
          label={t`行的排序`}
          value={sort}
          options={[
            ['now', t`最新`],
            ['peak', t`峰值`],
            ['turn', t`转强先后`],
          ]}
          onValue={(value) => setSort(value as BandSort)}
        />
      </div>
      <div className="kc-bb-legend">
        <HorizonLegend
          bands={Number(bandCount)}
          max={max}
          formatValue={show}
          labels={{ negative: flow ? t`流出` : t`跌`, positive: flow ? t`流入` : t`涨` }}
        />
        <Segmented
          size="sm"
          label={t`色带折几档`}
          value={bandCount}
          options={[
            ['1', '1'],
            ['2', '2'],
            ['3', '3'],
            ['4', '4'],
          ]}
          onValue={setBandCount}
        />
      </div>
      <HorizonChart
        className="kc-bb-chart"
        label={flow ? t`板块盘中净流入，${sorted.length} 行` : t`板块盘中涨跌幅，${sorted.length} 行`}
        rows={sorted.map((row) => ({
          key: row.line.code,
          label: row.line.name,
          values: row.values,
          selected: row.line.pinned,
          ...(onPick ? { onSelect: () => onPick(row.line.name) } : {}),
        }))}
        actionLabels={{ group: t`图工具`, table: t`表格视图`, exportCsv: t`导出 CSV`, fullscreen: t`全屏` }}
        tableLabel={t`板块盘中读数（表格视图）`}
        tableXHead={t`时刻`}
        max={max}
        bands={Number(bandCount)}
        rowHeight={rowHeight}
        tooltipMode="none"
        formatValue={show}
        formatX={{
          format: clockOfMinute,
          ticks: [
            { index: 0, label: '09:30' },
            { index: 60, label: '10:30' },
            { index: NOON, label: height === null ? '11:30' : '11:30/13:00' },
            { index: 180, label: '14:00' },
            { index: 240, label: '15:00' },
          ],
          breaks: [NOON],
          now: end,
          index: cursor === null ? null : at,
          onIndexChange: (next) => onCursor(next === null ? null : Math.min(next, lastM)),
          readout: 'hidden',
        }}
      />
      <div className="kc-bb-answers">
        {group(
          t`午后翻红`,
          answers.turned,
          (row) => clockOf(row.turns.redSince!),
          bands.some((row) => isAfternoon(row.turns.nowAt)) ? t`没有` : t`午后开盘才有`,
        )}
        {group(
          t`冲高回落`,
          answers.faded,
          (row) => t`${clockOf(row.turns.highAt)} 起 ${show(-row.turns.fade!)}`,
          t`没有`,
        )}
        {group(
          t`探底回升`,
          answers.rebounded,
          (row) => t`${clockOf(row.turns.lowAt)} 起 ${show(row.turns.rebound)}`,
          t`没有`,
        )}
      </div>
    </div>
  )
}
