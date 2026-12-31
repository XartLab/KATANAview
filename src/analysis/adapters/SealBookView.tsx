// SPDX-License-Identifier: AGPL-3.0-only
import { useRelated } from './board-focus'
import { StockLogo } from './StockLogo'
import { tradingMinute } from '@katanaview/market/cn-board-intraday'
import type { SealPendingReason } from '@katanaview/market/wire/cn/seals'
import { CN_TIME_ZONE } from '@katanaview/market/wire/cn/datasets'
import { useLingui } from '@lingui/react/macro'
import { type KeyboardEvent, useMemo } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { cnAmountText, formatValue } from '../format'
import {
  blockReason,
  sealCounts,
  sortSeals,
  trailPoints,
  type SealMetric,
  type SealRowView,
  type SealSort,
} from '../seal-book-model'
import { SealHoldView } from './SealHoldView'
import '../../styles/seal-book.css'

// 封板盘口件的画法（#2768，TSP L06 / L07 / L08）：上面一行切涨停 / 跌停池、封单额 / 量、排序，下面一行计数（真封、假封、待定、已离开板价），
// 整块降级时（没有五档能力、历史日期、还没取到）在列表上面写一句原因；列表一只一行：状态、名称、连板、封单（额或量，带同一侧最大值为满的横条；
// 假封写对面的挂单量）、封单额的当天小走势、最近一件事与时刻（骤减、炸板 / 翘板、回封、首封）。点一行联动品种。
// 配色：真封与回封用这一侧的涨跌色（涨停红、跌停绿，跟「红涨绿跌」的设置走：--pnl-up / --pnl-down），假封、骤减、开板这类风险用琥珀，
// 待定与已离开板价用淡字。窄格（容器查询，seal-book.css）收掉连板、走势与上游封单那几列。手写列表：KatanaUI 还没有带横条与小走势的
// A 股封单列表件（应搬到 KatanaUI，见 PR 正文）。行情类的面不加装饰动效。
// 同一份数还有一种画法「封得牢吗」（SealHoldView，#3124）：一只一条封单带，默认是它；这里的列表叫「明细」。

/** 走势小图的尺寸（px）：一格 72 宽放得下 240 个交易分钟的折线，18 高跟行高对齐，推导。 */
const SPARK = { w: 72, h: 18 }

/** hold 是「封得牢吗」（SealHoldView），list 是一只一行的明细表。 */
export type SealBookMode = 'hold' | 'list'

export type SealBookProps = {
  rows: readonly SealRowView[]
  view: SealBookMode
  onView?: (view: SealBookMode) => void
  /** 「封得牢吗」的门槛（成）。 */
  thin: number
  onThin?: (tenths: number) => void
  reason?: string | Problem | null
  /** 表的 asOf：最后一轮取盘口的时刻。 */
  asOf: number | null
  incomplete?: string
  side: 'up' | 'down'
  onSide?: (side: 'up' | 'down') => void
  metric: SealMetric
  onMetric?: (metric: SealMetric) => void
  sort: SealSort
  onSort?: (sort: SealSort) => void
  onPick?: (symbol: string) => void
}

const clock = (time: number | null) => (time === null ? '—' : formatValue(time, 'clock', { zone: CN_TIME_ZONE }).text)

export function SealBookView(props: SealBookProps) {
  const { t } = useLingui()
  const related = useRelated()
  const { side, metric, sort } = props
  const ofSide = useMemo(() => props.rows.filter((row) => row.side === side), [props.rows, side])
  const counts = sealCounts(ofSide)
  const block = blockReason(ofSide)
  // 整块都没有盘口（往日、没有五档）时画不出封单带：照旧列明细，至少看得到有哪些票、上游的封单额。
  const view = block ? 'list' : props.view
  const sorted = sortSeals(ofSide, sort, metric)
  const valueOf = (row: SealRowView) => (metric === 'amount' ? row.amount : row.qty)
  const max = Math.max(0, ...ofSide.filter((row) => row.status === 'real').map((row) => valueOf(row) ?? 0))
  const upCount = props.rows.filter((row) => row.side === 'up').length
  const downCount = props.rows.length - upCount
  const board = side === 'up' ? t`涨停` : t`跌停`
  const shares = (qty: number) => `${cnAmountText(qty)}${t`股`}`
  const show = (row: SealRowView) => {
    const value = valueOf(row)
    return value === null ? '—' : metric === 'amount' ? cnAmountText(value) : shares(value)
  }
  const reasonShort: Record<SealPendingReason, string> = {
    no_depth: t`没有五档`,
    historical: t`历史日期`,
    not_fetched: t`还没取到`,
    suspended: t`停牌`,
  }
  const blockText: Record<Exclude<SealPendingReason, 'suspended'>, string> = {
    no_depth: t`没有五档盘口，封板状态待定；在「连接 › A 股数据源」里指定五档盘口的源`,
    historical: t`往日的盘口没有存，封板状态待定，往日补不回来。`,
    not_fetched: t`今天还没取到五档，连续竞价时段每 10 秒取一轮。`,
  }
  const openName = side === 'up' ? t`炸板` : t`翘板`
  const eventLabel = (row: SealRowView) => {
    switch (row.lastEvent) {
      case 'drop':
        return t`骤减`
      case 'open':
        return openName
      case 'reseal':
        return t`回封`
      // 首封不算变化：「最近」只亮骤减、开板、回封，首封时刻在悬停里（#2771 评审）。
      default:
        return null
    }
  }
  const statusChip = (row: SealRowView) => {
    if (row.status === 'real') return { text: t`真封`, tone: side }
    if (row.status === 'fake') return { text: t`假封`, tone: 'warn' }
    if (row.status === 'none')
      return { text: row.opens > 0 ? openName : t`离板`, tone: row.opens > 0 ? 'warn' : 'mute' }
    return { text: t`待定`, tone: 'mute' }
  }
  const eventTitle = (row: SealRowView) =>
    row.events
      .map((event) => {
        const label =
          event.kind === 'drop'
            ? t`骤减`
            : event.kind === 'open'
              ? openName
              : event.kind === 'reseal'
                ? t`回封`
                : t`首封`
        const amount = event.amount === null ? '' : ` ${cnAmountText(event.amount)}`
        const before = event.before === null || event.kind !== 'drop' ? '' : t`（之前 ${cnAmountText(event.before)}）`
        return `${clock(event.time)} ${label}${amount}${before}`
      })
      .join('\n') +
    (row.eventCount > row.events.length ? `\n${t`另有更早的 ${row.eventCount - row.events.length} 件`}` : '')
  const keyPick = (event: KeyboardEvent, symbol: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      props.onPick?.(symbol)
    }
  }

  return (
    <div className="kc-sb" data-testid="seal-book" data-side={side}>
      <div className="kc-sb-bar">
        {!block && (
          <Segmented
            size="sm"
            label={t`画法`}
            value={view}
            options={[
              ['hold', t`封得牢吗`],
              ['list', t`明细`],
            ]}
            onValue={(value) => props.onView?.(value === 'list' ? 'list' : 'hold')}
          />
        )}
        <Segmented
          size="sm"
          label={t`池子`}
          value={side}
          options={[
            ['up', t`涨停 ${upCount}`],
            ['down', t`跌停 ${downCount}`],
          ]}
          onValue={(value) => props.onSide?.(value === 'down' ? 'down' : 'up')}
        />
        {view === 'list' && (
          <>
            <Segmented
              size="sm"
              label={t`封单`}
              value={metric}
              options={[
                ['amount', t`封单额`],
                ['qty', t`封单量`],
              ]}
              onValue={(value) => props.onMetric?.(value === 'qty' ? 'qty' : 'amount')}
            />
            <Segmented
              size="sm"
              label={t`排序`}
              value={sort}
              options={[
                ['seal', t`封单`],
                ['first', t`首封`],
                ['streak', t`连板`],
                ['event', t`异动`],
              ]}
              onValue={(value) =>
                props.onSort?.(value === 'first' || value === 'streak' || value === 'event' ? value : 'seal')
              }
            />
          </>
        )}
        <span className="kc-sb-spacer" />
        {/* 整块待定时没有取到过盘口，不写「盘口 hh:mm」（那是表的时刻，不是盘口的）。 */}
        {!block && (
          <span className="kc-sb-asof" title={t`最后一次取到盘口的时刻（北京时间）`}>
            {t`盘口 ${clock(props.asOf)}`}
          </span>
        )}
      </div>
      {view === 'list' && (
        <p className="kc-sb-counts" data-testid="seal-counts">
          <span className={`kc-sb-count is-${side}`}>
            {t`真封`} <b>{counts.real}</b>
          </span>
          <span className="kc-sb-count is-warn">
            {t`假封`} <b>{counts.fake}</b>
          </span>
          <span className="kc-sb-count is-mute">
            {t`待定`} <b>{counts.pending}</b>
          </span>
          {counts.none > 0 && (
            <span className="kc-sb-count is-mute">
              {t`离开${board}价`} <b>{counts.none}</b>
            </span>
          )}
        </p>
      )}
      {props.reason ? (
        <p className="kc-sb-block" data-testid="seal-block">
          <ReasonText reason={props.reason} />
        </p>
      ) : block ? (
        <p className="kc-sb-block" data-testid="seal-block" data-reason={block}>
          {blockText[block]}
          {props.incomplete && block === 'no_depth' && <span className="kc-sb-detail">{props.incomplete}</span>}
        </p>
      ) : props.incomplete ? (
        <p className="kc-sb-note">{props.incomplete}</p>
      ) : null}
      {ofSide.length === 0 && !props.reason ? (
        <p className="kc-sb-empty">{side === 'up' ? t`这一天没有涨停` : t`这一天没有跌停`}</p>
      ) : view === 'hold' ? (
        <SealHoldView
          // 换到另一侧是另一批票：拖到哪一刻从头来。
          key={side}
          rows={ofSide}
          side={side}
          asOf={props.asOf}
          thin={props.thin}
          onThin={props.onThin}
          onPick={props.onPick}
        />
      ) : (
        <div className="kc-sb-scroll">
          <table className="kc-sb-table">
            <thead>
              <tr>
                <th className="kc-sb-c-status">{t`状态`}</th>
                <th className="kc-sb-c-name">{t`名称`}</th>
                <th className="kc-sb-c-streak">{side === 'up' ? t`连板` : t`连跌停`}</th>
                <th className="kc-sb-c-seal">{metric === 'amount' ? t`封单额` : t`封单量`}</th>
                <th className="kc-sb-c-trail">{t`封单走势`}</th>
                <th className="kc-sb-c-event">{t`最近`}</th>
                <th className="kc-sb-c-pool" title={t`池子上游给的封单额（快照值，不分真假）`}>
                  {t`池封单`}
                </th>
              </tr>
            </thead>
            <tbody>
              {related
                .first(sorted, (row) => row.symbol)
                .map((row) => {
                  const chip = statusChip(row)
                  const value = valueOf(row)
                  const label = eventLabel(row)
                  const risky = row.lastEvent === 'drop' || row.lastEvent === 'open'
                  // 一整天都没封死过（走势全是 0）不画一条贴底的线，写「—」。
                  const points = row.trail.some(([, amount]) => amount > 0) ? trailPoints(row.trail, tradingMinute) : []
                  return (
                    <tr
                      key={row.symbol}
                      tabIndex={0}
                      data-status={row.status}
                      {...related.mark(row.symbol)}
                      onClick={() => props.onPick?.(row.symbol)}
                      onKeyDown={(event) => keyPick(event, row.symbol)}
                    >
                      <td className="kc-sb-c-status">
                        <span className={`kc-sb-chip is-${chip.tone}`}>{chip.text}</span>
                      </td>
                      <td
                        className="kc-sb-c-name"
                        title={`${row.name} ${row.symbol}${row.industry ? ` · ${row.industry}` : ''}`}
                      >
                        <StockLogo symbol={row.symbol} />
                        <span className="kc-sb-name">{row.name}</span>
                        <span className="kc-sb-code">{row.symbol.slice(0, 6)}</span>
                      </td>
                      <td className="kc-sb-c-streak">
                        {row.streak === null ? '—' : side === 'up' ? t`${row.streak} 板` : t`${row.streak} 天`}
                      </td>
                      <td className="kc-sb-c-seal">
                        {row.status === 'pending' ? (
                          // 整块原因已经在列表上面写了一句，每行不再重复（同屏不重复同一个数，不变量清单）。
                          <span className="kc-sb-reason">{row.reason && !block ? reasonShort[row.reason] : '—'}</span>
                        ) : row.status === 'fake' && (row.against ?? 0) > 0 ? (
                          <span className="kc-sb-against" title={t`对面在${board}价上还有挂单没清`}>
                            {side === 'up' ? t`卖 ${shares(row.against ?? 0)}` : t`买 ${shares(row.against ?? 0)}`}
                          </span>
                        ) : row.status === 'fake' ? (
                          <span className="kc-sb-against">{t`板上无单`}</span>
                        ) : (
                          <span className="kc-sb-seal">
                            <span
                              className={`kc-sb-bar-fill is-${row.status === 'real' ? side : 'mute'}`}
                              style={{
                                width: `${max > 0 && value !== null ? Math.min(100, (value / max) * 100) : 0}%`,
                              }}
                            />
                            <span className="kc-sb-seal-text">{row.status === 'real' ? show(row) : '—'}</span>
                          </span>
                        )}
                      </td>
                      <td className="kc-sb-c-trail">
                        {points.length > 1 ? (
                          <svg
                            width={SPARK.w}
                            height={SPARK.h}
                            viewBox={`0 0 ${SPARK.w} ${SPARK.h}`}
                            aria-hidden="true"
                          >
                            <polyline
                              className={`kc-sb-spark is-${side}`}
                              points={points
                                .map(
                                  (p) =>
                                    `${((p.m / 240) * SPARK.w).toFixed(1)},${(SPARK.h - 1 - p.v * (SPARK.h - 2)).toFixed(1)}`,
                                )
                                .join(' ')}
                            />
                          </svg>
                        ) : (
                          <span className="kc-sb-dash">—</span>
                        )}
                      </td>
                      <td className="kc-sb-c-event" title={eventTitle(row) || undefined}>
                        {label ? (
                          <span
                            className={`kc-sb-event is-${risky ? 'warn' : row.lastEvent === 'reseal' ? side : 'mute'}`}
                          >
                            {label}
                            <span className="kc-sb-event-time">{clock(row.lastEventAt)}</span>
                          </span>
                        ) : (
                          <span className="kc-sb-dash">—</span>
                        )}
                      </td>
                      <td className="kc-sb-c-pool">
                        {row.poolSealAmount === null ? '—' : cnAmountText(row.poolSealAmount)}
                      </td>
                    </tr>
                  )
                })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
