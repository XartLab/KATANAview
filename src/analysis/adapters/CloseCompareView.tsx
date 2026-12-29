// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, DataGridHostProvider, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { ReasonText } from '../../ui/ReasonText'
import { useGridCountTexts } from '../../ui/grid-texts'
import { compareItemsOf, compareTally, type CompareItem } from '../digest-model'
import { formatValue } from '../format'
import type { TableData } from '../table-rows'
import { TABLE_ROW_PX, useTableDensity } from './density'

// 收盘今昨对比（复盘吧 Z41）：cn.closeCompare 的 12 项并排，差值与好坏由 data-engine 判。颜色表示好坏、不表示方向（变好用涨色，变差用跌色），
// 箭头是方向。窄格先收「上一交易日」一列。

const MINUS = '−'

/** 列宽（像素）：指标名最长「赚钱效应」4 个汉字约 52px，读数「1.23万亿」约 56px，差值「▲ +1340亿 +12.2%」约 110px，各加内距。依据：推导，2026-12-05 截图核对。 */
const WIDTH = { label: 76, value: 80, delta: 128 } as const

function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

export function CloseCompareView({ data }: { data: TableData; asOf?: string | null }) {
  const { t } = useLingui()
  const density = useTableDensity()
  const texts = useGridCountTexts()
  const items = useMemo(() => compareItemsOf(data.rows), [data.rows])
  const today = items[0]?.date ?? null
  const before = items[0]?.beforeDate ?? null
  const tally = compareTally(items)
  // 连板高度可能两天都缺历史，保留这一行显示缺数。全表都缺数时仍列出所有项。
  const known = items.filter((item) => item.key === 'maxStreak' || item.today !== null || item.before !== null)
  const shown = known.some((item) => item.today !== null || item.before !== null) ? known : items
  const weekdays = [t`周日`, t`周一`, t`周二`, t`周三`, t`周四`, t`周五`, t`周六`]
  const names: Record<string, string> = {
    shChange: t`上证指数`,
    szChange: t`深证成指`,
    cybChange: t`创业板指`,
    amount: t`两市成交额`,
    rising: t`上涨家数`,
    falling: t`下跌家数`,
    limitUp: t`涨停`,
    limitDown: t`跌停`,
    brokenRate: t`炸板率`,
    maxStreak: t`连板高度`,
    prevLimitUpChange: t`赚钱效应`,
    emotionScore: t`温度`,
  }
  const signedValue = (key: string) => key === 'shChange' || key === 'szChange' || key === 'cybChange'

  const value = (item: CompareItem, number: number | null) => {
    if (item.kind === 'percent')
      return formatValue(number === null ? null : number / 100, 'percent', {
        signed: signedValue(item.key) || item.key === 'prevLimitUpChange',
        digits: 2,
      })
    if (item.kind === 'amount') return formatValue(number, 'cnAmount', { signed: false, cn: true })
    return formatValue(number, 'number', { signed: false, digits: 0 })
  }
  const deltaText = (item: CompareItem): string => {
    const delta = item.delta
    if (delta === null) return '—'
    const sign = delta > 0 ? '+' : delta < 0 ? MINUS : '±'
    if (item.kind === 'percent') return `${sign}${Math.abs(delta).toFixed(2)}pp`
    if (item.kind === 'amount') {
      const body = formatValue(Math.abs(delta), 'cnAmount', { signed: false, cn: true }).text
      const ratio =
        item.ratio === null ? '' : ` ${formatValue(item.ratio / 100, 'percent', { signed: true, digits: 1 }).text}`
      return `${sign}${body}${ratio}`
    }
    return `${sign}${Math.abs(delta)}`
  }
  const arrow = (item: CompareItem) =>
    item.delta === null || item.verdict === 'flat' ? '' : item.delta > 0 ? '▲' : '▼'
  const verdictText = (item: CompareItem) =>
    item.verdict === 'better'
      ? t`变好`
      : item.verdict === 'worse'
        ? t`变差`
        : item.verdict === 'flat'
          ? t`没变`
          : item.verdict === 'neutral'
            ? t`只看方向`
            : t`缺数据`

  /* oxlint-disable react-hooks/exhaustive-deps -- 列只随语言变；读数从行里取 */
  const columns = useMemo(
    (): GridColumn<CompareItem>[] => [
      { id: 'label', type: 'text', priority: 1, compact: true, rowHeader: true, text: (item) => names[item.key] ?? '' },
      {
        id: 'today',
        type: 'number',
        priority: 3,
        text: (item) => value(item, item.today).text,
        tone: (item) =>
          signedValue(item.key) || item.key === 'prevLimitUpChange' ? value(item, item.today).tone : undefined,
      },
      {
        id: 'before',
        type: 'number',
        priority: 4,
        text: (item) => value(item, item.before).text,
        tone: () => 'muted',
      },
      {
        id: 'delta',
        type: 'custom',
        priority: 2,
        compact: true,
        text: (item) => `${arrow(item)} ${deltaText(item)}`.trim(),
        title: (item) => verdictText(item),
        cell: (item) => (
          <span className={`kc-an-compare-delta is-${item.verdict ?? 'unknown'}`}>
            <span className="kc-an-compare-arrow" aria-hidden="true">
              {arrow(item)}
            </span>
            <span className="kc-an-compare-num">{deltaText(item)}</span>
            <span className="kc-visually-hidden">{verdictText(item)}</span>
          </span>
        ),
      },
    ],
    [t],
  )
  /* oxlint-enable react-hooks/exhaustive-deps */

  if (!today)
    return (
      <p className={`kc-an-table-reason${data.reason ? ' is-unavailable' : ''}`}>
        {data.reason ? <ReasonText reason={data.reason} /> : t`还没有存下任何交易日的数据，无法对比`}
      </p>
    )
  const dayText = (date: string) => `${date.slice(5)} ${weekdays[weekdayOf(date)]}`
  const layout: GridColumnLayout[] = [
    { id: 'label', label: t`指标`, width: WIDTH.label, visible: true, fixed: true, align: 'start' },
    { id: 'today', label: dayText(today), width: WIDTH.value, visible: true, align: 'end' },
    {
      id: 'before',
      label: before ? dayText(before) : t`上一交易日`,
      width: WIDTH.value,
      visible: true,
      align: 'end',
    },
    { id: 'delta', label: t`较上一交易日`, width: WIDTH.delta, visible: true, align: 'end' },
  ]
  const missing = items[0]?.missing ?? null
  return (
    <div className="kc-an-compare">
      <p className="kc-an-compare-head">
        <span className="kc-an-compare-tally">
          <span className="is-better">{t`变好 ${tally.better} 项`}</span>
          <span className="is-worse">{t`变差 ${tally.worse} 项`}</span>
          {tally.unknown > 0 && <span className="is-unknown">{t`缺数据 ${tally.unknown} 项`}</span>}
        </span>
        <span className="kc-an-compare-dates">
          {before ? t`${dayText(today)} 对比 ${dayText(before)}` : t`${dayText(today)}，存档里没有上一交易日`}
        </span>
      </p>
      <DataGridHostProvider value={{ texts }}>
        <DataGrid<CompareItem>
          columns={columns}
          layout={layout}
          rows={shown}
          rowId={(item) => item.key}
          label={t`今昨对比`}
          presorted
          density={density}
          fit
          stretch
          collapseColumns
          interactive={false}
          maxHeight={shown.length * TABLE_ROW_PX[density] + 40}
          classNames={{ root: 'kc-an-grid kc-an-compare-grid' }}
        />
      </DataGridHostProvider>
      {missing && (
        <ul className="kc-an-compare-missing">
          {missing.split(' | ').map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
