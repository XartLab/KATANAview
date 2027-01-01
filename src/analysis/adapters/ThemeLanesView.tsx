// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type ReactNode } from 'react'
import { sameTheme } from '@katanaview/market/cn-themes'
import { lanesAt, placeTags, type LaneRow, type LaneStock, type ThemeLane } from '../theme-lanes-model'
import { useRelated } from './board-focus'
import { DayScrub } from './DayScrub'
import { clockOfMinute, clockOfPull, DAY, useSlide } from './day-tape'
import { labelWidth } from './label-width'
import { PulledNumber } from './PulledNumber'
import { ReplayButton } from './ReplayButton'
import { StockMark, ThemeIcon } from './ThemeIcon'
import { useReplay } from './use-replay'
import { useSize } from './use-size'
import '../../styles/board-rotation.css'
import '../../styles/day-tape.css'
import '../../styles/ladder-hero.css'
import '../../styles/theme-lanes.css'

// 「题材龙头」（#3124）：一个题材一条跑道，封住的票按时刻落在上面；拖时间往回看那时谁领头、后来有没有人跟。
// 每条前面的小柱是这个题材最近 5 天各几只涨停，看它是刚起来还是在退。只在拖和重放时动，数据刷新直接换。

export type ThemeLanesProps = {
  lanes: readonly ThemeLane[]
  /** 今天封住的一共几只（一只票可以在几条跑道里）。 */
  total: number
  empty: ReactNode
  /** 取到过、重取失败时的「停在几点 · 原因」。 */
  stale?: ReactNode
  day: string
  end: number
  onStock?: (code: string) => void
  /** 看板选中的题材：它那条跑道提到最前。 */
  picked?: string
}

/** 名字最多叠几行；「没有同伴的」票多，多给两行。 */
const LINES = 2
const ALONE_LINES = 5
const LINE_H = 18

export function ThemeLanesView({ lanes, total, empty, stale, day, end, onStock, picked = '' }: ThemeLanesProps) {
  const { t } = useLingui()
  const [at, setAt] = useState<number | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [axis, size] = useSize<HTMLDivElement>()
  const m = Math.min(at ?? end, end)
  const related = useRelated()
  const all = useMemo(() => lanesAt(lanes, m), [lanes, m])
  const rows = useMemo(() => {
    const mine = (row: LaneRow) => row.lane.theme !== null && sameTheme(row.lane.theme, picked)
    return [...all.filter(mine), ...all.filter((row) => !mine(row))]
  }, [all, picked])
  const list = useSlide(
    rows.map((row) => row.lane.theme ?? ''),
    String(at),
  )
  const [playing, setPlaying] = useReplay((ratio) => {
    setAt(ratio >= 1 ? null : Math.round(end * ratio))
    return ratio >= 1
  })
  if (lanes.length === 0) return <p className="kc-tl-empty">{empty}</p>

  const back = m < end
  // 主角：点了哪个题材就是哪个；没点就是看板选中的，再没有就是涨停最多的。
  const star =
    rows.find((row) => row.lane.theme !== null && row.lane.theme === focus) ??
    rows.find((row) => row.lane.theme !== null && row.sealed.length > 0)
  const first = all.find((row) => row.lane.theme !== null)
  const sealed = new Set(rows.flatMap((row) => row.sealed.map((stock) => stock.code))).size
  const tierText = (stock: LaneStock) => (stock.streak > 1 ? t`${stock.streak} 板` : '')
  const clockOf = (stock: LaneStock) => (stock.auction ? t`竞价` : clockOfMinute(stock.minute))
  const tagWidth = (stock: LaneStock) =>
    10 + labelWidth(stock.name) + (stock.streak > 1 ? 4 + labelWidth(tierText(stock)) : 0) + 4

  const lane = (row: LaneRow) => {
    const { theme, days } = row.lane
    const placed = placeTags(
      row.sealed,
      size.width,
      theme === null ? ALONE_LINES : LINES,
      (minute) => (minute / DAY) * size.width,
      tagWidth,
    )
    const peak = Math.max(1, ...days.map((n) => n ?? 0))
    return (
      <li
        key={theme ?? ''}
        data-key={theme ?? ''}
        className="kc-tl-row kc-tl-cols"
        data-alone={theme === null || undefined}
      >
        {theme === null ? (
          <span className="kc-tl-name">{t`其他题材`}</span>
        ) : (
          <button
            type="button"
            className="kc-tl-name kc-marked"
            title={theme}
            aria-pressed={star === row}
            onClick={() => setFocus(focus === theme ? null : theme)}
          >
            <ThemeIcon name={theme} size={13} />
            {theme}
          </button>
        )}
        <span
          className="kc-tl-days"
          title={days.length > 0 ? t`最近 5 个交易日涨停只数：${days.map((n) => n ?? '—').join('、')}` : undefined}
        >
          {days.map((n, index) => (
            <i
              key={index}
              data-today={index === days.length - 1 || undefined}
              data-none={n === null || undefined}
              style={{ height: `${n === null ? 0 : Math.max(8, (n / peak) * 100)}%` }}
            />
          ))}
        </span>
        <span className="kc-tl-lane" style={{ height: placed.lines * LINE_H }}>
          {placed.tags.map(({ stock, x, line }) => (
            <button
              key={stock.code}
              type="button"
              {...related.mark(stock.code)}
              className="kc-tl-tag"
              data-lead={(row.leader === stock && theme !== null) || undefined}
              data-open={stock.opens > 0 || undefined}
              style={{ left: x, top: line * LINE_H }}
              title={[
                stock.name,
                stock.streak > 1 ? tierText(stock) : t`首板`,
                t`${clockOf(stock)} 封板`,
                stock.opens > 0 && t`开板 ${stock.opens} 次`,
                stock.reasons,
              ]
                .filter(Boolean)
                .join(' · ')}
              onClick={() => onStock?.(stock.code)}
            >
              {stock.name}
              {stock.streak > 1 && <b>{tierText(stock)}</b>}
            </button>
          ))}
          {placed.rest > 0 && <span className="kc-tl-rest">+{placed.rest}</span>}
        </span>
        <span className="kc-tl-count">
          <b>{row.sealed.length}</b>
          {back && row.later > 0 && <i>+{row.later}</i>}
        </span>
      </li>
    )
  }

  return (
    <div className="kc-tl" data-testid="theme-lanes">
      {stale}
      <div className="kc-br-bar">
        <p className="kc-tl-say" data-moved={at !== null || undefined} data-testid="theme-lanes-say">
          <b>{clockOfPull(m)}</b>
          <span data-now="">
            {t`封住`}{' '}
            <strong>
              <PulledNumber text={String(sealed)} value={sealed} pulled={at !== null} />
            </strong>{' '}
            {back ? t`只，全天 ${total} 只` : t`只`}
          </span>
          {first ? (
            back && (
              <span data-more={first.later > 0 || undefined}>
                {first.later > 0 ? t`之后又有 ${first.later} 只涨停` : t`之后没有新增涨停`}
              </span>
            )
          ) : (
            <span>{t`还没有哪个题材有 2 只涨停`}</span>
          )}
        </p>
        <span className="kc-br-spacer" />
        <ReplayButton
          playing={playing}
          disabled={end === 0}
          onClick={() => {
            if (!playing) setAt(0)
            setPlaying(!playing)
          }}
        />
        <span className="kc-br-clock">{`${day.slice(5)} ${clockOfPull(end)}`}</span>
      </div>
      {star && <ThemeLead row={star} m={m} clock={star.leader ? clockOf(star.leader) : ''} />}
      <div className="kc-dt-scroll kc-tl-scroll">
        <div className="kc-tl-axis kc-tl-cols">
          <DayScrub
            label={t`选择时刻`}
            end={end}
            at={at}
            onAt={(next) => {
              setPlaying(false)
              setAt(next)
            }}
          />
          <span className="kc-tl-th">{t`只数`}</span>
        </div>
        <ul ref={list}>{rows.map(lane)}</ul>
        <div className="kc-tl-over kc-tl-cols" aria-hidden="true">
          <div ref={axis}>
            {[60, 120, 180].map((minute) => (
              <i key={minute} style={{ left: `${(minute / DAY) * 100}%` }} />
            ))}
            {back && <i data-now style={{ left: `${(m / DAY) * 100}%` }} />}
          </div>
        </div>
      </div>
    </div>
  )
}

const STEP = 2
/** 主角这一行：题材名、龙头，和这一天里它的涨停怎么一只只多起来——跟下面的跑道同一把时间尺。 */
function ThemeLead({ row, m, clock }: { row: LaneRow; m: number; clock: string }) {
  const { t } = useLingui()
  const { theme, stocks } = row.lane
  const peak = Math.max(1, stocks.length)
  const { leader } = row
  return (
    <section className="kc-tl-lead kc-tl-cols" data-testid="theme-lead">
      <header>
        <strong className="kc-marked" title={theme ?? undefined}>
          {theme && <ThemeIcon name={theme} size={16} />}
          {theme}
        </strong>
        {leader && (
          <p className="kc-marked" title={`${leader.name} ${clock}`}>
            {t`龙头`} <StockMark symbol={leader.code} size={14} theme={theme} />
            {leader.name} {leader.streak > 1 ? t`${leader.streak} 板` : t`首板`}
          </p>
        )}
      </header>
      <div>
        <div className="kc-lh-scan" key={theme}>
          <svg
            viewBox={`0 0 ${DAY} ${peak}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={t`${theme} 这一天的涨停只数`}
          >
            {Array.from({ length: DAY / STEP }, (_, index) => {
              const minute = index * STEP
              const count = stocks.filter((stock) => stock.minute < minute + STEP).length
              return (
                <rect
                  key={minute}
                  x={minute}
                  y={peak - count}
                  width={STEP * 0.62}
                  height={count}
                  data-board=""
                  data-after={minute > m || undefined}
                />
              )
            })}
          </svg>
          <i />
        </div>
      </div>
      <b>{row.sealed.length}</b>
    </section>
  )
}
