// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { DataGrid, DataGridHostProvider, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { NEEDS_HIGH_LOW, type MinuteFeature } from '@katanaview/market/cn-minute-features'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type ReactNode } from 'react'
import type { Problem } from '../../i18n/problem'
import { Button } from '../../ui/Button'
import { ReasonText } from '../../ui/ReasonText'
import { StaleNote } from '../../ui/StaleNote'
import type { Stale } from '../format'
import { Segmented } from '../../ui/Segmented'
import { useGridCountTexts } from '../../ui/grid-texts'
import type { MinuteDayView, MinuteRowView } from '../minute-signals-model'
import { useTableDensity } from './density'
import { MinuteChart } from './MinuteChart'
import { useMinuteLabels, type MinuteLabels } from './minute-labels'
import '../../styles/minute-signals.css'

// 「分钟信号」件（MinuteSignals，#3043，TSP G03 / G04）的外壳与「今天」页：上面一行切「今天 / 回放」、写品种与算到哪一分钟；
// 「今天」：最后一根走完的那一分钟的读数（四组：价、量、位置、板），一张分时小图（价、均价、昨收、放量比竖条），下面逐分钟的表（新的在上）。
// 点表里一行或图上一处：图上那一分钟亮起，联动组的图表跳到那一分钟。这一天的问题（一字板、缺分钟、只有每分钟收盘价…）写在读数上面一行。
// 颜色：比昨收、比开盘的涨跌跟「红涨绿跌」设置（--pnl-up / --pnl-down）；放量比 ≥ 3 倍用琥珀；距高低、距涨跌停不分涨跌，用正文色。
// 应搬到 KatanaUI 的：读数组（ReadoutGroups）与分时小图（MinuteChart）是通用的 A 股件，这次来不及发版，先放应用里（见 PR 正文）。

export type MinutePage = 'today' | 'replay'

export type MinuteSignalsProps = {
  page: MinutePage
  onPage: (page: MinutePage) => void
  symbol: string | null
  status: 'loading' | 'ready' | 'error'
  reason: string | Problem | null
  day: MinuteDayView | null
  /** 盘中：算到哪一分钟；收盘了是 null。 */
  live: boolean
  onPick?: (row: MinuteRowView) => void
  /** 点一行跳图表没成（没进联动组）时写的话。 */
  notice?: string | null
  replay: ReactNode
  /** 定时重取失败、画的是上一次的读数：停在哪一刻与原因（决策记录 0037）。 */
  stale?: Stale | null
  /** 「重试」：宿主整块重建、重新取（env.retry）；没给不画。 */
  onRetry?: () => void
}

const HOT = 3

const sign = (value: number) => (value > 0 ? '+' : value < 0 ? '−' : '')
export const pctText = (value: number | null) =>
  value === null ? '—' : `${sign(value)}${Math.abs(value * 100).toFixed(2)}%`
const multipleText = (value: number | null) => (value === null ? '—' : `${value.toFixed(2)}×`)
const priceText = (value: number | null) => (value === null ? '—' : value.toFixed(2))
const toneOf = (value: number | null) => (value === null || value === 0 ? undefined : value > 0 ? 'up' : 'down')

/** 表的列宽（px）：钟点「10:15」约 34px，价「1234.56」约 52px，比例「+10.00%」约 56px，放量比「12.34×」约 46px，各加内距。推导，2026-12-24 截图核对。 */
const WIDTH = { clock: 52, price: 68, pct: 72, multiple: 60 } as const

const FEATURE_TEXT: Record<MinuteFeature, (value: number | null) => string> = {
  price: priceText,
  vwap: priceText,
  pctVsPrevClose: pctText,
  pctFromOpen: pctText,
  volRatio1: multipleText,
  volRatio3: multipleText,
  volRatio5: multipleText,
  dayHighDist: pctText,
  dayLowDist: pctText,
  open30HighDist: pctText,
  open30LowDist: pctText,
  limitUpDist: pctText,
  limitDownDist: pctText,
}
export const featureText = (feature: MinuteFeature, value: number | null) => FEATURE_TEXT[feature](value)

/** 表的列：钟点在前，名称与主数（价、比昨收）优先留，窄格先收开盘 30 分钟与距跌停。 */
const TABLE: readonly { feature: MinuteFeature; priority: number; width: number; signed?: boolean; hot?: boolean }[] = [
  { feature: 'price', priority: 2, width: WIDTH.price },
  { feature: 'pctVsPrevClose', priority: 2, width: WIDTH.pct, signed: true },
  { feature: 'vwap', priority: 4, width: WIDTH.price },
  { feature: 'pctFromOpen', priority: 6, width: WIDTH.pct, signed: true },
  { feature: 'volRatio1', priority: 3, width: WIDTH.multiple, hot: true },
  { feature: 'volRatio3', priority: 5, width: WIDTH.multiple, hot: true },
  { feature: 'volRatio5', priority: 5, width: WIDTH.multiple, hot: true },
  { feature: 'dayHighDist', priority: 7, width: WIDTH.pct },
  { feature: 'dayLowDist', priority: 7, width: WIDTH.pct },
  { feature: 'open30HighDist', priority: 9, width: WIDTH.pct },
  { feature: 'open30LowDist', priority: 9, width: WIDTH.pct },
  { feature: 'limitUpDist', priority: 8, width: WIDTH.pct },
  { feature: 'limitDownDist', priority: 10, width: WIDTH.pct },
]

function ReadoutGroups(props: {
  row: MinuteRowView
  labels: MinuteLabels
  textOf: (feature: MinuteFeature, value: number | null) => string
}) {
  const { row, labels, textOf } = props
  const { t } = useLingui()
  const cell = (feature: MinuteFeature, kind: 'signed' | 'hot' | 'plain' = 'plain') => {
    const value = row[feature]
    const tone =
      kind === 'signed' ? toneOf(value) : kind === 'hot' && value !== null && value >= HOT ? 'hot' : undefined
    return (
      <div className="kc-ms-read" key={feature}>
        <dt>{labels.short[feature]}</dt>
        <dd className={tone ? `is-${tone}` : undefined} title={labels.feature[feature]}>
          {textOf(feature, value)}
        </dd>
      </div>
    )
  }
  return (
    <div className="kc-ms-reads" aria-label={t`${row.clock} 走完时的读数`}>
      <dl className="kc-ms-group">
        <p className="kc-ms-group-name">{t({ message: '价', context: '分钟信号的读数组' })}</p>
        {cell('price')}
        {cell('vwap')}
        {cell('pctVsPrevClose', 'signed')}
        {cell('pctFromOpen', 'signed')}
      </dl>
      <dl className="kc-ms-group">
        <p className="kc-ms-group-name">{t`放量比`}</p>
        {cell('volRatio1', 'hot')}
        {cell('volRatio3', 'hot')}
        {cell('volRatio5', 'hot')}
      </dl>
      <dl className="kc-ms-group">
        <p className="kc-ms-group-name">{t({ message: '位置', context: '分钟信号的读数组' })}</p>
        {cell('dayHighDist')}
        {cell('dayLowDist')}
        {cell('open30HighDist')}
        {cell('open30LowDist')}
      </dl>
      <dl className="kc-ms-group">
        <p className="kc-ms-group-name">{t({ message: '板', context: '分钟信号的读数组' })}</p>
        <p className="kc-ms-issues-note">{t`涨跌停按现在的名字算`}</p>
        {cell('limitUpDist')}
        {cell('limitDownDist')}
      </dl>
    </div>
  )
}

function TodayPage(props: MinuteSignalsProps & { labels: MinuteLabels }) {
  const { t } = useLingui()
  const density = useTableDensity()
  const texts = useGridCountTexts()
  const [selected, setSelected] = useState<number | null>(null)
  const { labels, day } = props
  const closeOnly = day?.issues.includes('closeOnly') ?? false
  const noLimit = (day?.limitError ?? null) !== null
  const textOf = (feature: MinuteFeature, value: number | null) =>
    (closeOnly && NEEDS_HIGH_LOW.includes(feature)) ||
    (noLimit && (feature === 'limitUpDist' || feature === 'limitDownDist'))
      ? t`判断不了`
      : featureText(feature, value)
  /* oxlint-disable react-hooks/exhaustive-deps -- 列只随语言与这一天有没有高低价变；读数从行里取 */
  const columns = useMemo(
    (): GridColumn<MinuteRowView>[] => [
      { id: 'clock', type: 'text', priority: 1, compact: true, rowHeader: true, text: (row) => row.clock },
      ...TABLE.map((one): GridColumn<MinuteRowView> => ({
        id: one.feature,
        type: 'number',
        priority: one.priority,
        compact: one.feature === 'pctVsPrevClose',
        text: (row) => textOf(one.feature, row[one.feature]),
        sort: (row) => row[one.feature] ?? undefined,
        tone: (row) => (one.signed ? toneOf(row[one.feature]) : row[one.feature] === null ? 'muted' : undefined),
        ...(one.hot
          ? {
              render: (row: MinuteRowView) =>
                (row[one.feature] ?? 0) >= HOT ? (
                  <span className="kc-ms-hot">{textOf(one.feature, row[one.feature])}</span>
                ) : (
                  textOf(one.feature, row[one.feature])
                ),
            }
          : {}),
        title: () => labels.feature[one.feature],
      })),
    ],
    [t, closeOnly, noLimit],
  )
  /* oxlint-enable react-hooks/exhaustive-deps */
  if (!props.symbol) return <p className="kc-ms-empty">{t`在联动组里选一只沪深京 A 股，这里逐分钟写它今天的读数。`}</p>
  if (!/^\d{6}\.(XSHG|XSHE|BJSE)$/.test(props.symbol))
    return <p className="kc-ms-empty">{t`分钟信号只看沪深京 A 股；${props.symbol} 不是。`}</p>
  if (props.status === 'error')
    return (
      <p className="kc-ms-empty is-error">
        {props.reason ? <ReasonText reason={props.reason} /> : t`取不到分钟 K。`}
        {props.onRetry && (
          <Button type="button" variant="link" size="sm" onClick={props.onRetry}>
            {t`重试`}
          </Button>
        )}
      </p>
    )
  if (props.status === 'loading' || !day)
    return (
      <p className="kc-ms-empty">
        <Skeleton shape="inline" label={t`正在取分钟 K…`} />
      </p>
    )
  const newest = [...day.rows].reverse()
  const latest = day.rows.at(-1)!
  const pick = (row: MinuteRowView) => {
    setSelected(row.time)
    props.onPick?.(row)
  }
  const layout: GridColumnLayout[] = [
    { id: 'clock', label: t`时刻`, width: WIDTH.clock, visible: true, fixed: true, align: 'start' },
    ...TABLE.map((one) => ({
      id: one.feature,
      label: labels.short[one.feature],
      width: one.width,
      visible: true,
      align: 'end' as const,
    })),
  ]
  return (
    <>
      {props.stale && (
        <StaleNote className="is-inline" at={props.stale.at} reason={props.stale.reason}>
          {props.onRetry && (
            <Button type="button" variant="link" size="sm" onClick={props.onRetry}>
              {t`重试`}
            </Button>
          )}
        </StaleNote>
      )}
      {day.barsError !== null && <p className="kc-ms-issues">{t`一分钟 K 没取到：${day.barsError}`}</p>}
      {day.limitError !== null && <p className="kc-ms-issues">{t`日 K 没取到，涨跌停价判断不了：${day.limitError}`}</p>}
      {day.issues.length > 0 && (
        <p className="kc-ms-issues">
          {day.issues.map((issue) => (
            <span key={issue} className={`kc-ms-chip is-${issue === 'oneWord' ? 'board' : 'warn'}`}>
              {labels.issue[issue] ?? issue}
            </span>
          ))}
          <span className="kc-ms-issues-note">
            {day.issues.includes('closeOnly')
              ? t`这一天只有每分钟收盘价，判断不了日内和开盘 30 分钟高低点`
              : day.issues.includes('gaps')
                ? t`缺的分钟不补零量，放量比按实有的柱往前数。`
                : day.issues.includes('noAmount')
                  ? t`上游不给成交额，分时均价没有。`
                  : day.issues.includes('oneWord')
                    ? t`一字板：放量比与距高低照实写。`
                    : null}
          </span>
        </p>
      )}
      <ReadoutGroups row={latest} labels={labels} textOf={textOf} />
      <MinuteChart rows={day.rows} prevClose={day.prevClose} selected={selected} onPick={pick} />
      <DataGridHostProvider value={{ texts }}>
        <DataGrid<MinuteRowView>
          columns={columns}
          layout={layout}
          rows={newest}
          rowId={(row) => String(row.time)}
          label={t`逐分钟读数`}
          presorted
          density={density}
          collapseColumns
          onOpen={pick}
          rowState={{ isOpened: (row) => row.time === selected }}
          stretch
          classNames={{ root: 'kc-an-grid kc-ms-grid' }}
        />
      </DataGridHostProvider>
    </>
  )
}

export function MinuteSignalsView(props: MinuteSignalsProps) {
  const { t } = useLingui()
  const labels = useMinuteLabels()
  const day = props.day
  return (
    <div className="kc-ms" data-page={props.page}>
      <header className="kc-ms-bar">
        <Segmented
          size="sm"
          label={t`分钟信号的页`}
          value={props.page}
          options={[
            ['today', t`今天`],
            ['replay', t`回放`],
          ]}
          onValue={(value) => props.onPage(value === 'replay' ? 'replay' : 'today')}
        />
        {props.page === 'today' && !day && props.symbol && (
          <span className="kc-ms-title">
            <code>{props.symbol}</code>
          </span>
        )}
        {props.page === 'today' && day && (
          <span className="kc-ms-title">
            <b>{day.name ?? day.symbol}</b>
            <code>{day.symbol}</code>
          </span>
        )}
        <span className="kc-ms-spacer" />
        {props.page === 'today' && day && (
          <span className="kc-ms-asof">
            {props.live
              ? t`${day.date} · 算到 ${day.rows.at(-1)?.clock ?? '—'}`
              : t`${day.date} · 全天 ${day.rows.length} 根`}
          </span>
        )}
      </header>
      {props.notice && (
        <p className="kc-ms-notice" role="status">
          {props.notice}
        </p>
      )}
      {props.page === 'today' ? <TodayPage {...props} labels={labels} /> : props.replay}
    </div>
  )
}
