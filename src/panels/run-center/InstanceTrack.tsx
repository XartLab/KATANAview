// SPDX-License-Identifier: AGPL-3.0-only
import type { PaperInstance } from '@katanaview/market/wire/trading'
import { useLingui } from '@lingui/react/macro'
import { signed } from '../kit/number-text'
import { LiveTrack } from '../kit/prospect/LiveTrack'
import { standingOf } from '../kit/prospect/prospect-model'
import { pnlTone } from './run-center-model'
import './instance-track.css'

const DAY_MS = 86_400_000

/** 一条在跑的策略：上线以来赚了多少，走得还像不像回测。 */
export function InstanceTrack({ row }: { row: Omit<PaperInstance, 'lastAction'> }) {
  const { t } = useLingui()
  const { started = 0, track = [], expect } = row
  const { time, total } = track.at(-1) ?? { time: started, total: 0 }
  const day = (time - started) / DAY_MS
  const verdict = {
    under: t`比回测推的最差 5% 还差`,
    within: t`在回测推的范围里`,
    over: t`比回测推的最好 5% 还好`,
  }
  // 不满一天，几笔成交就能冲出范围，先不比。
  const standing = expect && day >= 1 ? standingOf(expect, day, total) : null
  const today = Number(row.today ?? 0)
  const used = Math.min(1, Math.max(0, -today / row.dailyLoss))
  const tone = pnlTone(String(total))
  return (
    <div className="kc-ins-track" data-standing={standing ?? undefined}>
      <div className="kc-ins-track-head">
        <strong className={tone ? `is-${tone}` : undefined}>{signed(total)}</strong>
        <span>{row.name}</span>
        {standing && <span className="kc-ins-standing">{verdict[standing]}</span>}
      </div>
      <div className="kc-ins-track-figure">
        <LiveTrack expect={expect} started={started} track={track} />
      </div>
      <div
        className="kc-ins-room"
        role="meter"
        aria-label={t`今天的亏损上限用了多少`}
        aria-valuemin={0}
        aria-valuemax={row.dailyLoss}
        aria-valuenow={used * row.dailyLoss}
      >
        <i style={{ transform: `scaleX(${used})` }} />
        <span>{t`今天还能亏 ${signed(Math.max(0, row.dailyLoss + Math.min(0, today))).replace('+', '')}`}</span>
      </div>
    </div>
  )
}
