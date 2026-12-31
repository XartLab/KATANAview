// SPDX-License-Identifier: AGPL-3.0-only
import { StreakBadge } from '@katana-ui/react/cn'
import { tradingMinute } from '@katanaview/market/cn-board-intraday'
import { useLingui } from '@lingui/react/macro'
import { memo, useMemo, useState, type CSSProperties } from 'react'
import { RollingText } from '../../ui/RollingText'
import { Slider } from '../../ui/Slider'
import { cnAmountText } from '../format'
import type { SealRowView } from '../seal-book-model'
import {
  holdAnswer,
  holdRow,
  holdTrack,
  openedBy,
  RIBBON_H,
  ribbonPath,
  thinPoints,
  sortHold,
  THIN_MAX,
  THIN_MIN,
  type HoldRate,
  type HoldRow,
  type HoldTrack,
} from '../seal-hold-model'
import { clockOfMinute, clockOfPull, DAY, useSlide } from './day-tape'
import { DayScrub } from './DayScrub'
import { StockLogo } from './StockLogo'
import '../../styles/seal-hold.css'

// 封板盘口的「封得牢吗」画法（#3124）：一只一条封单带，越细剩得越少，低于门槛的那几段用琥珀色。拖门槛、拖时刻，带子的颜色、排序和上面的答案一起变。
// 搬自 XartLab/design-pipeline examples/a-share-board 的「盘中 · 封得牢吗」（用户 2026-12-24 点的样板格），数换成 cn.seals 的真实走势；
// 样例用全局时间条，这里时间刻度自己能拖。往回拖时后面那段压淡、照样看得见，答案改问「那时不稳的，后来炸了几只」。
// 换序时行滑过去：只在用户拖门槛或拖时刻时动，每 10 秒的刷新直接换（行情类的面不加装饰动效，docs/agents/ui-skills.md）。

export type SealHoldProps = {
  /** 这一侧（涨停或跌停）的票。 */
  rows: readonly SealRowView[]
  side: 'up' | 'down'
  /** 最后一轮取盘口的时刻：时间刻度画到这里为止。 */
  asOf: number | null
  /** 门槛（成，1–9）。 */
  thin: number
  onThin?: (tenths: number) => void
  onPick?: (symbol: string) => void
}

const percent = (rate: HoldRate) => (rate.total > 0 ? Math.round((rate.opened / rate.total) * 100) : null)

const Ribbon = memo(function Ribbon({ track, thin }: { track: HoldTrack; thin: number }) {
  const all = useMemo(() => ribbonPath(track.points), [track])
  const weak = useMemo(() => {
    const thinned = thinPoints(track.points, thin)
    return ribbonPath(track.points, (point) => thinned.has(point))
  }, [track, thin])
  const first = track.points.find((point) => point.amount > 0)
  return (
    <svg className="kc-sh-ribbon" viewBox={`0 0 ${DAY} ${RIBBON_H}`} preserveAspectRatio="none" aria-hidden="true">
      {first && <path className="kc-sh-base" d={`M${first.m} ${RIBBON_H / 2}H${track.points.at(-1)!.m}`} />}
      <path className="kc-sh-all" d={all} />
      <path className="kc-sh-weak" d={weak} />
    </svg>
  )
})

export function SealHoldView({ rows, side, asOf, thin, onThin, onPick }: SealHoldProps) {
  const { t } = useLingui()
  // 拖着的时候先在这里走，松手才写回去存（每一步都写会跟着存一次布局）。
  const [draft, setDraft] = useState<number | null>(null)
  const [pulled, setPulled] = useState<number | null>(null)
  const tenths = draft ?? thin
  const end = asOf === null ? DAY : Math.min(DAY, Math.max(0, Math.floor(tradingMinute(asOf))))
  const at = pulled !== null && pulled < end ? pulled : null
  const tracks = useMemo(() => rows.map(holdTrack), [rows])
  const shown = useMemo(
    () => sortHold(tracks.flatMap((track) => holdRow(track, at, tenths / 10) ?? [])),
    [tracks, at, tenths],
  )
  const answer = useMemo(() => holdAnswer(shown, at, tenths / 10), [shown, at, tenths])
  const order = useMemo(() => shown.map((item) => item.track.row.symbol), [shown])
  const list = useSlide(order, `${tenths}@${at ?? 'now'}`)
  const up = side === 'up'

  const rate = (tone: 'weak' | 'firm', value: HoldRate, what: string) => {
    const share = percent(value)
    const n = value.opened
    const then = at === null ? (up ? t`炸了 ${n}` : t`翘了 ${n}`) : up ? t`后来炸了 ${n}` : t`后来翘了 ${n}`
    return (
      <p className="kc-dt-rate" data-tone={tone} data-testid={`seal-hold-${tone}`}>
        <span>{what}</span>
        <span className="kc-dt-rate-bar" aria-hidden="true">
          <i style={{ width: `${share ?? 0}%` }} />
        </span>
        <span>{then}</span>
        <b>{share === null ? '—' : `${share}%`}</b>
      </p>
    )
  }

  const reading = (item: HoldRow) => {
    const { row, spells } = item.track
    if (item.group === 'unknown') return { amount: '—', left: row.reason === 'suspended' ? t`停牌` : t`没取到` }
    if (item.group === 'open') {
      const last = openedBy(spells, at).at(-1)
      if (!last) return { amount: '—', left: row.status === 'fake' ? t`假封` : t`没封` }
      return { amount: clockOfMinute(last.to!), left: up ? t`炸了` : t`翘了` }
    }
    const left = item.left
    return {
      amount: item.amount === null ? '—' : cnAmountText(item.amount),
      // 接近满的写「满」；往下取到一位小数，跟门槛比大小时看着不矛盾（5.7 成在六成的门槛下不稳，不写成 6 成）。
      left:
        left === null
          ? '—'
          : left > 0.955
            ? t`满`
            : t`${Math.max(0.1, Math.floor(left * 100 + 1e-9) / 10).toFixed(1)} 成`,
    }
  }

  return (
    <div
      className="kc-dt kc-sh"
      data-testid="seal-hold"
      data-side={side}
      style={{ '--dt-at': (at ?? DAY) / DAY } as CSSProperties}
    >
      <div className="kc-dt-head">
        <div className="kc-dt-ask">
          <span>{t`封单剩不到`}</span>
          <span className="kc-dt-slider">
            <Slider
              label={t`封单剩不到几成算不稳`}
              value={tenths}
              min={THIN_MIN}
              max={THIN_MAX}
              step={0.5}
              onValue={setDraft}
              onCommit={(value) => {
                setDraft(null)
                onThin?.(value)
              }}
            />
          </span>
          <b className="kc-sh-thin">{t`${tenths} 成`}</b>
          <span>{t`算不稳`}</span>
          <span>{t`（剩几成跟今天到此刻最高的封单额比）`}</span>
        </div>
        <div className="kc-dt-say">
          <p className="kc-dt-big" data-some={answer.shaky > 0 || undefined} data-testid="seal-hold-shaky">
            <b>
              <RollingText text={String(answer.shaky)} value={answer.shaky} animate resize />
            </b>
            <span>{at === null ? t`只不稳` : t`只在 ${clockOfPull(at)} 不稳`}</span>
          </p>
          <div className="kc-dt-rates">
            {rate(
              'weak',
              answer.thin,
              at === null ? t`薄过 ${answer.thin.total} 回` : t`不稳的 ${answer.thin.total} 只`,
            )}
            {rate(
              'firm',
              answer.thick,
              at === null ? t`没薄过 ${answer.thick.total} 回` : t`稳的 ${answer.thick.total} 只`,
            )}
          </div>
        </div>
      </div>
      <div className="kc-dt-scroll">
        <div className="kc-dt-axis kc-dt-cols">
          <DayScrub label={t`看哪一刻的封单`} end={end} at={at} onAt={setPulled} />
          <span className="kc-dt-th">{t`封单额`}</span>
          <span className="kc-dt-th">{t`剩`}</span>
          <span className="kc-dt-th kc-sh-opens">{t`开板`}</span>
        </div>
        <div className="kc-dt-body">
          <ul className="kc-dt-list" ref={list}>
            {shown.map((item) => {
              const { row } = item.track
              const { amount, left } = reading(item)
              return (
                <li key={row.symbol} data-key={row.symbol} data-group={item.group}>
                  <button
                    type="button"
                    className="kc-dt-row kc-dt-cols"
                    title={`${row.name} ${row.symbol}${row.industry ? ` · ${row.industry}` : ''}`}
                    onClick={() => onPick?.(row.symbol)}
                  >
                    <span className="kc-dt-name">
                      <StockLogo symbol={row.symbol} />
                      <span>{row.name}</span>
                      {up && row.streak !== null && row.streak > 1 && <StreakBadge streak={row.streak} />}
                    </span>
                    <Ribbon track={item.track} thin={tenths / 10} />
                    <span className="kc-sh-amount">{amount}</span>
                    <b className="kc-sh-left">{left}</b>
                    <span className="kc-sh-opens">
                      {item.later ? <em>{up ? t`后来炸` : t`后来翘`}</em> : item.opens > 0 ? t`开 ${item.opens}` : ''}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {at !== null && (
            <div className="kc-dt-cursor kc-dt-cols" aria-hidden="true">
              <span />
              <span>
                <i style={{ left: `${(at / DAY) * 100}%` }} />
              </span>
            </div>
          )}
        </div>
        {shown.length === 0 && (
          <p className="kc-dt-none">{at === null ? t`还没有封住的票` : t`${clockOfPull(at)} 还没有封住的票`}</p>
        )}
      </div>
    </div>
  )
}
