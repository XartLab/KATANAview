// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, DataGridHostProvider, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { ReasonText } from '../../ui/ReasonText'
import { useGridCountTexts } from '../../ui/grid-texts'
import { compareItems, compareTally, digestRows, lastTwo, type CompareItem } from '../digest-model'
import { formatValue } from '../format'
import type { TableData } from '../table-rows'
import { TABLE_ROW_PX, useTableDensity } from './density'

// 收盘今昨对比（#2681，复盘吧 Z41「收盘速览」的昨日对比）：今天与上一交易日并排，每项差值加方向箭头。
// 颜色表示好坏、不表示方向：变好用涨色（A 股的红），变差用跌色（绿），中性与没变是弱色——跌停变多箭头朝上，但颜色是变差的绿；
// 哪项变大算变好写在 digest-model.ts 的 COMPARE_METRICS。窄格先收「上一交易日」一列，指标、差值、今天留着。

const MINUS = '−'

/** 列宽（像素）：指标名最长「赚钱效应」4 个汉字约 52px，读数「1.23万亿」约 56px，差值「▲ +1340亿 +12.2%」约 110px，各加内距。依据：推导，2026-12-05 截图核对。 */
const WIDTH = { label: 76, value: 80, delta: 128 } as const

function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

export function CloseCompareView({ data, through }: { data: TableData; through: string | null }) {
  const { t } = useLingui()
  const density = useTableDensity()
  const texts = useGridCountTexts()
  const rows = useMemo(() => digestRows(data.rows, through), [data.rows, through])
  const { today, before } = lastTwo(rows)
  const items = useMemo(() => compareItems(today, before), [today, before])
  const tally = compareTally(items)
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
      return formatValue(number, 'percent', {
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
    if (item.kind === 'percent') return `${sign}${Math.abs(delta * 100).toFixed(2)}pp`
    if (item.kind === 'amount') {
      const body = formatValue(Math.abs(delta), 'cnAmount', { signed: false, cn: true }).text
      const ratio =
        item.ratio === null ? '' : ` ${formatValue(item.ratio, 'percent', { signed: true, digits: 1 }).text}`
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
            : t`判不了`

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
        {data.reason ? <ReasonText reason={data.reason} /> : t`还没有存下任何一个交易日，没得比`}
      </p>
    )
  const dayText = (date: string) => `${date.slice(5)} ${weekdays[weekdayOf(date)]}`
  const layout: GridColumnLayout[] = [
    { id: 'label', label: t`指标`, width: WIDTH.label, visible: true, fixed: true, align: 'start' },
    { id: 'today', label: dayText(today.date), width: WIDTH.value, visible: true, align: 'end' },
    {
      id: 'before',
      label: before ? dayText(before.date) : t`上一交易日`,
      width: WIDTH.value,
      visible: true,
      align: 'end',
    },
    { id: 'delta', label: t`较上一交易日`, width: WIDTH.delta, visible: true, align: 'end' },
  ]
  const missing = [today, before].filter((row) => row?.missing)
  return (
    <div className="kc-an-compare">
      <p className="kc-an-compare-head">
        <span className="kc-an-compare-tally">
          <span className="is-better">{t`变好 ${tally.better} 项`}</span>
          <span className="is-worse">{t`变差 ${tally.worse} 项`}</span>
          {tally.unknown > 0 && <span className="is-unknown">{t`判不了 ${tally.unknown} 项`}</span>}
        </span>
        <span className="kc-an-compare-dates">
          {before
            ? t`${dayText(today.date)} 对比 ${dayText(before.date)}`
            : t`${dayText(today.date)}，存档里没有上一交易日`}
        </span>
      </p>
      <DataGridHostProvider value={{ texts }}>
        <DataGrid<CompareItem>
          columns={columns}
          layout={layout}
          rows={items}
          rowId={(item) => item.key}
          label={t`今昨对比`}
          presorted
          density={density}
          fit
          stretch
          collapseColumns
          interactive={false}
          maxHeight={items.length * TABLE_ROW_PX[density] + 40}
          classNames={{ root: 'kc-an-grid kc-an-compare-grid' }}
        />
      </DataGridHostProvider>
      {missing.length > 0 && (
        <ul className="kc-an-compare-missing">
          {missing.map((row) => (
            <li key={row!.date}>{t`${row!.date.slice(5)} 缺：${row!.missing!}`}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
