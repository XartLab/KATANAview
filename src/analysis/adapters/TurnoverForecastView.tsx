// SPDX-License-Identifier: AGPL-3.0-only
import { tradingMinute } from '@katanaview/market/cn-board-intraday'
import { useLingui } from '@lingui/react/macro'
import { useCallback, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { StaleNote } from '../../ui/StaleNote'
import { cnAmountText, formatValue, type Stale } from '../format'
import { rowAt, type ProjectionRow } from '../limit-desk-model'
import '../../styles/limit-desk.css'

// 两市预测成交件（#2739，复盘吧 Z90 顶条的「预测成交」）：大数是此刻（或游标那一分钟）的预测全天成交额，旁边写明「估算 · 按近 N 日分时节奏」；
// 下面一条小图是全天里每一分钟的预测（看它怎么收敛），虚线是上一个交易日的全天。悬停或拖动小图看任一分钟（回放），双击回到最新。
// 再下面一行是昨日涨停今日表现（cn.sentiment 的平均涨跌幅与红盘率）。开盘太早、节奏不足的不估，写「—」与原因，不拿累计外推冒充。

/** 小图最矮的高：顶条一格里只有这么高（看板模板「题材涨停」）；格子高时图跟着长，到 CSS 的上限为止。 */
const MIN_H = 40

export type TurnoverForecastProps = {
  rows: readonly ProjectionRow[]
  reason?: string | Problem | null
  /** 刷新失败、留着上一次的行（决策记录 0037）：大数照最后一次的写，上面写「停在 14:32 · 原因」，不当成此刻的读数。 */
  stale?: Stale | null
  /** 昨日涨停今日平均涨跌幅与红盘率（小数）；取不到是 null。 */
  prevChange: number | null
  prevRedRate: number | null
}

/** 量一个元素的宽与高：回调 ref（元素晚出现、换掉时也接得上；空态时还没有这个元素）。 */
function useSize<T extends HTMLElement>() {
  const [size, setSize] = useState({ width: 0, height: MIN_H })
  const ref = useCallback((node: T | null) => {
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      setSize((old) =>
        Math.abs(old.width - width) < 0.5 && Math.abs(old.height - height) < 0.5
          ? old
          : { width, height: Math.max(MIN_H, height) },
      )
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

const tone = (value: number | null) => (value === null || value === 0 ? undefined : value > 0 ? 'up' : 'down')

export function TurnoverForecastView(props: TurnoverForecastProps) {
  const { t } = useLingui()
  const [cursor, setCursor] = useState<number | null>(null)
  const [chartRef, { width, height: H }] = useSize<HTMLDivElement>()
  const row = rowAt(props.rows, cursor)
  const latest = props.rows.at(-1) ?? null
  const days = row?.profileDays ?? 0
  const why =
    row === null
      ? null
      : row.status === 'too_early'
        ? t`开盘太早，暂不估算`
        : row.status === 'few_days'
          ? t`近几日分时只有 ${days} 天，暂不估算`
          : row.status === 'no_data'
            ? t`这一分钟的累计成交取不到`
            : null
  const versus =
    row?.projected != null && row.prevTotal != null && row.prevTotal > 0 ? row.projected / row.prevTotal - 1 : null

  const points = props.rows.flatMap((item) =>
    item.projected === null ? [] : [{ x: (tradingMinute(item.time) / 240) * width, value: item.projected }],
  )
  const values = [...points.map((point) => point.value), ...(latest?.prevTotal != null ? [latest.prevTotal] : [])]
  const low = values.length > 0 ? Math.min(...values) * 0.97 : 0
  const high = values.length > 0 ? Math.max(...values) * 1.03 : 1
  const y = (value: number) => H - 2 - ((value - low) / Math.max(1, high - low)) * (H - 4)
  const cursorX = row && cursor !== null ? (tradingMinute(row.time) / 240) * width : null

  const scrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (props.rows.length === 0 || width <= 0) return
    const box = event.currentTarget.getBoundingClientRect()
    const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
    const minute = share * 240
    const target = props.rows.reduce((best, item) =>
      Math.abs(tradingMinute(item.time) - minute) < Math.abs(tradingMinute(best.time) - minute) ? item : best,
    )
    setCursor(target.time)
  }

  return (
    <div className="kc-tf" data-slot="turnover-forecast" data-stale={props.stale ? '' : undefined}>
      {props.stale && <StaleNote className="is-inline" at={props.stale.at} reason={props.stale.reason} />}
      <div className="kc-tf-main">
        <b className="kc-tf-value" data-slot="turnover-forecast-value" title={why ?? undefined}>
          {row?.projected != null ? cnAmountText(row.projected) : '—'}
        </b>
        <span className="kc-tf-basis" data-slot="turnover-forecast-basis">
          {why ?? t`估算 · 按近 ${days} 日分时节奏`}
        </span>
      </div>
      {props.rows.length === 0 ? (
        <p className="kc-tf-line">{props.reason ? <ReasonText reason={props.reason} /> : t`还没有分时`}</p>
      ) : (
        <p className="kc-tf-line">
          <span className="kc-tf-clock">{row?.clock}</span>
          <span>
            {t`已成交`} <b>{row?.cumAmount != null ? cnAmountText(row.cumAmount) : '—'}</b>
          </span>
          {row?.ratio != null && (
            <span>
              {t`典型完成`} <b>{formatValue(row.ratio, 'percent', { digits: 0, signed: false }).text}</b>
            </span>
          )}
          {versus !== null && (
            <span>
              {t`比上一交易日`}{' '}
              <b data-tone={tone(versus)}>{formatValue(versus, 'percent', { digits: 1, signed: true }).text}</b>
            </span>
          )}
        </p>
      )}
      <div
        className="kc-tf-chart"
        ref={chartRef}
        role="img"
        aria-label={t`全天每分钟的预测成交，虚线是上一个交易日全天`}
        onPointerMove={scrub}
        onPointerDown={scrub}
        onPointerLeave={() => setCursor(null)}
        onDoubleClick={() => setCursor(null)}
      >
        {width > 0 && (
          <svg width={width} height={H} aria-hidden="true">
            {latest?.prevTotal != null && (
              <line className="kc-tf-prev" x1={0} x2={width} y1={y(latest.prevTotal)} y2={y(latest.prevTotal)} />
            )}
            {points.length > 1 && (
              <polyline
                className="kc-tf-path"
                points={points.map((point) => `${point.x.toFixed(1)},${y(point.value).toFixed(1)}`).join(' ')}
              />
            )}
            {cursorX !== null && <line className="kc-tf-cursor" x1={cursorX} x2={cursorX} y1={0} y2={H} />}
          </svg>
        )}
      </div>
      <p className="kc-tf-line" data-slot="turnover-forecast-prev">
        <span>{t`昨日涨停今日`}</span>
        <b data-tone={tone(props.prevChange)}>
          {props.prevChange === null ? '—' : formatValue(props.prevChange, 'percent', { digits: 2, signed: true }).text}
        </b>
        <span>{t`红盘率`}</span>
        <b>
          {props.prevRedRate === null
            ? '—'
            : formatValue(props.prevRedRate, 'percent', { digits: 0, signed: false }).text}
        </b>
      </p>
    </div>
  )
}
