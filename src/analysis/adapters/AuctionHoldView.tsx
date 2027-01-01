// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { Segmented } from '../../ui/Segmented'
import {
  countsOf,
  goneAt,
  HOLD_GROUPS,
  holdGroupOf,
  momentOf,
  QUEUE_LOCK,
  isSt,
  QUEUE_MINUTES,
  stateAt,
  weightOf,
  type HoldGroup,
  type HoldShow,
  type HoldStock,
} from '../auction-hold-model'
import { cnAmountText, formatValue } from '../format'
import { useRelated } from './board-focus'
import { PulledNumber } from './PulledNumber'
import { ReplayButton } from './ReplayButton'
import { useReplay } from './use-replay'
import '../../styles/board-rotation.css'
import '../../styles/day-tape.css'
import '../../styles/auction-hold.css'

// 「涨停留存」（#3124）：上面一分钟一根柱，拖着看 9:15 到 9:25 谁掉了、谁新来；下面按昨天几板分开，一只一格。
// 搬自 XartLab/design-pipeline examples/a-share-board 的「盘前 · 涨停还剩几只」，数换成本机服务存的竞价五档。
// 只有拖、点、重放时才动；数据刷新直接换，不加装饰动效。

export type AuctionHoldProps = {
  stocks: readonly HoldStock[]
  /** 存到了哪几分钟。 */
  recorded: readonly number[]
  empty: ReactNode
  day: string
  show: HoldShow
  onShow?: (show: HoldShow) => void
  onStock?: (symbol: string) => void
}

const clock = (minute: number) => `9:${15 + minute}`
/** 小柱画满是没撮合的买单占流通多少；待定（#3124），先按 5% 画。 */
const FULL = 0.05
const percent = (value: number) => formatValue(value, 'percent', { digits: 1, signed: false }).text

/** 不到这么多就写成 0.0%，不分买卖：显示只到 0.1%，这是它的一半。 */
const EVEN = 0.0005

export function AuctionHoldView(props: AuctionHoldProps) {
  const { t } = useLingui()
  const { stocks, recorded, show } = props
  const related = useRelated()
  const [at, setAt] = useState<number | null>(null)
  const dragging = useRef(false)
  const counts = useMemo(() => countsOf(stocks, recorded), [stocks, recorded])
  const first = recorded[0] ?? 0
  const last = recorded.at(-1) ?? 0
  /** 离那一刻最近的、存到了的一分钟。 */
  const near = (minute: number) =>
    recorded.reduce((best, item) => (Math.abs(item - minute) < Math.abs(best - minute) ? item : best), first)
  const minute = at === null ? last : near(at)
  const moment = useMemo(() => momentOf(stocks, recorded, minute), [stocks, recorded, minute])
  const [playing, setPlaying] = useReplay((ratio) => {
    setAt(ratio >= 1 ? null : first + (last - first) * ratio)
    return ratio >= 1
  })

  if (stocks.length === 0) return <p className="kc-ah-empty">{props.empty}</p>

  const peak = Math.max(...counts.map((item) => item.on))
  /** 卖的多写「卖 0.3%」，不写负号。 */
  const restText = (weight: number) => (weight <= -EVEN ? t`卖 ${percent(-weight)}` : percent(Math.max(0, weight)))
  const names: Record<HoldGroup, string> = {
    3: t`昨天 3 板以上`,
    2: t`昨天 2 板`,
    1: t`昨天首板`,
    0: t`昨天没涨停`,
    [-1]: t`昨天连板数未知`,
  }
  const pull = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const spot = Math.floor(((event.clientX - box.left) / Math.max(1, box.width)) * QUEUE_MINUTES)
    const next = near(Math.min(QUEUE_MINUTES - 1, Math.max(0, spot)))
    setAt(next === last ? null : next)
  }
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key]
    const place = recorded.indexOf(minute)
    const next =
      step !== undefined
        ? recorded[Math.min(recorded.length - 1, Math.max(0, place + step))]!
        : event.key === 'Home'
          ? first
          : event.key === 'End' || event.key === 'Escape'
            ? last
            : null
    if (next === null) return
    event.preventDefault()
    setPlaying(false)
    setAt(next === last ? null : next)
  }

  return (
    <div className="kc-ah" data-testid="auction-hold">
      <div className="kc-br-bar">
        <Segmented
          label={t`筛选范围`}
          value={show}
          options={[
            ['all', t`全部`],
            ['on', t`仍在涨停价`],
            ['gone', t`已掉下`],
          ]}
          onValue={(value) => props.onShow?.(value === 'on' || value === 'gone' ? value : 'all')}
        />
        <span className="kc-br-spacer" />
        {at !== null && !playing && (
          <Button variant="ghost" size="sm" className="kc-dt-now" onClick={() => setAt(null)}>{t`回到最新`}</Button>
        )}
        <ReplayButton
          playing={playing}
          what={t`用 12 秒重放竞价`}
          disabled={last <= first}
          onClick={() => {
            if (!playing) setAt(first)
            setPlaying(!playing)
          }}
        />
      </div>
      <p className="kc-ah-say" data-testid="auction-hold-say">
        <b>
          {props.day.slice(5)} {clock(minute)}
        </b>
        <span>
          {t`留在涨停价`}{' '}
          <strong>
            <PulledNumber text={String(moment.on)} value={moment.on} pulled={at !== null} />
          </strong>{' '}
          {t`只`}
        </span>
        {minute > first && (
          <span>
            {t`从 ${clock(first)} 起减少`}{' '}
            <strong>
              <PulledNumber text={String(moment.gone)} value={moment.gone} pulled={at !== null} />
            </strong>{' '}
            {t`只，新增 ${moment.came} 只`}
          </span>
        )}
        <span>
          {t`未撮合买单`} <strong>{cnAmountText(moment.rest)}</strong>
        </span>
      </p>
      <div
        className="kc-ah-bars"
        role="slider"
        tabIndex={0}
        aria-label={t`选择竞价时刻`}
        aria-valuemin={first}
        aria-valuemax={last}
        aria-valuenow={minute}
        aria-valuetext={clock(minute)}
        onKeyDown={onKey}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          setPlaying(false)
          dragging.current = true
          event.currentTarget.setPointerCapture?.(event.pointerId)
          pull(event)
        }}
        onPointerMove={(event) => {
          if (dragging.current) pull(event)
        }}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
        onDoubleClick={() => setAt(null)}
      >
        {Array.from({ length: QUEUE_MINUTES }, (_, index) => {
          const count = counts.find((item) => item.minute === index)
          return (
            <span
              key={index}
              data-on={index === minute || undefined}
              data-later={index > minute || undefined}
              data-lock={index === QUEUE_LOCK || undefined}
            >
              <b>{count ? count.on : '—'}</b>
              <span className="kc-ah-stack">
                {count && (
                  <>
                    <i style={{ height: `${((count.on - count.stay) / peak) * 100}%` }} />
                    <i data-stay style={{ height: `${(count.stay / peak) * 100}%` }} />
                  </>
                )}
              </span>
              <em>{clock(index)}</em>
            </span>
          )
        })}
      </div>
      <p className="kc-ah-key">
        <span data-stay>{t`到最后仍在`}</span>
        <span data-left>{t`后来掉下`}</span>
        <span>{t`虚线后不能撤单，再掉下是卖单所致`}</span>
        <span>{t`每格：未撮合买单占流通盘的比例，每分钟一根`}</span>
        {stocks.some((stock) => stock.after !== null) && <span>{t`实心圆：开盘后封住`}</span>}
        {stocks.some((stock) => stock.boards === null && isSt(stock.name)) && (
          <span>{t`涨停池不含 ST 股，查不到连板数和封板结果`}</span>
        )}
      </p>
      <div className="kc-ah-groups">
        {HOLD_GROUPS.map((group) => {
          // 到这一分钟挂过的才算进来：后来才挂上的不算掉了。
          const all = stocks.filter((stock) => holdGroupOf(stock.boards) === group && stateAt(stock, minute) !== 'wait')
          const on = all.filter((stock) => stock.points[minute]).length
          const cells = related.first(
            all.filter((stock) => show === 'all' || show === stateAt(stock, minute)),
            (stock) => stock.code,
          )
          if (cells.length === 0) return null
          return (
            <section key={group}>
              <h4>
                {names[group]} <b>{on}</b>
                <span>{t`/ ${all.length} 只`}</span>
              </h4>
              <div>
                {cells.map((stock) => {
                  const point = stock.points[minute]
                  const gone = goneAt(stock, minute, recorded)
                  return (
                    <Button
                      variant="ghost"
                      key={stock.code}
                      {...related.mark(stock.code)}
                      className="kc-ah-cell"
                      data-gone={gone !== null || undefined}
                      data-sell={weightOf(stock, minute) <= -EVEN || undefined}
                      title={
                        point ? t`已撮合 ${cnAmountText(point.matched)}，未撮合 ${cnAmountText(point.rest)}` : undefined
                      }
                      onClick={() => props.onStock?.(stock.code)}
                    >
                      <b>{stock.name}</b>
                      <span className="kc-ah-trail" aria-hidden="true">
                        {stock.points.map((item, index) => (
                          <i
                            key={index}
                            data-later={index > minute || undefined}
                            data-sell={(item && item.rest < 0) || undefined}
                            style={{
                              height: item ? Math.max(2, Math.min(1, Math.abs(weightOf(stock, index)) / FULL) * 14) : 0,
                            }}
                          />
                        ))}
                      </span>
                      <span className="kc-ah-num">
                        {gone !== null ? t`${clock(gone)} 掉` : stock.cap ? restText(weightOf(stock, minute)) : '—'}
                      </span>
                      {stock.after !== null && (
                        <u
                          data-miss={!stock.after || undefined}
                          aria-label={stock.after ? t`开盘后封住` : t`开盘后没封住`}
                        />
                      )}
                    </Button>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
