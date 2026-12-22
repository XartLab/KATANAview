// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { useReplay } from '../../../connections/sources/data-sources'
import { caughtUp, replayFollows, replayTime } from '../../../connections/sources/replay'
import { zoneShort, type DisplayZone } from '../../../time/zone'
import { clockText, speedText } from './replay'

// 图表状态区里的「回放中」标识（#251，取代原来顶栏的琥珀色徽标；照 TradingView 在图表上标出回放中）：
// 这张图跟着回放走时一直挂着，写速度（回放时刻在提示里，发起回放那张图的控制条上也有读数），跟实时行情分得开（不能把回放当成实时看）。

/** 这张图跟不跟着回放走（单图时只有发起的那张，全部图表时都跟）。 */
export function useFollowsReplay(panelId: string): boolean {
  return replayFollows(useReplay(), panelId)
}

export function ReplayStatus({ panelId, zone }: { panelId: string; zone: DisplayZone }) {
  const { t } = useLingui()
  const replay = useReplay()
  const [now, setNow] = useState(() => Date.now())
  const following = replayFollows(replay, panelId)
  useEffect(() => {
    if (!following) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [following])
  if (!replay || !following) return null
  const state = caughtUp(replay, now) ? t`已追上` : replay.playing ? speedText(replay.speed) : t`暂停`
  return (
    <span
      className="kc-chart-replay"
      title={t({
        message: `这张图在回放：K 线按回放时刻（${clockText(replayTime(replay, now), zone)} ${zoneShort(zone)}）走，不是实时行情`,
        context: 'tooltip',
      })}
    >
      {t`回放 · ${state}`}
    </span>
  )
}
