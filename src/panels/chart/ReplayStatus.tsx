// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { useReplay } from '../../connections/data-sources'
import { caughtUp, replayFollows, replayTime } from '../../connections/replay'
import { zoneShort, type DisplayZone } from '../../time/zone'
import { manualTradingBlocked } from '../kit/manual-trading'
import { clockText, speedText } from './replay'

// 图表状态区里的「回放中」标识（#251，取代原来顶栏的琥珀色徽标；照 TradingView 在图表上标出回放中）：
// 这张图跟着回放走时一直挂着，写速度（回放时刻在提示里，发起回放那张图的控制条上也有读数），跟实时行情分得开（不能把回放当成实时看）。

/** 这张图跟不跟着回放走（单图时只有发起的那张，全部图表时都跟）。 */
export function useFollowsReplay(panelId: string): boolean {
  return replayFollows(useReplay(), panelId)
}

export function ReplayStatus({
  panelId,
  zone,
  symbol,
}: {
  panelId: string
  zone: DisplayZone
  /** 这张图的品种：A 股没有逐笔，提示里要说明按柱走、只看。 */
  symbol?: string | null
}) {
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
  const time = `${clockText(replayTime(replay, now), zone)} ${zoneShort(zone)}`
  // A 股公开数据只有 K 线、没有逐笔（#2396）：回放一根一根地走，柱内的价格走势看不到；也不下单
  const title = manualTradingBlocked(symbol)
    ? t({
        message: `这张图在回放：K 线按回放时刻（${time}）走，不是实时行情。A 股没有逐笔，一根柱收盘后才出现，正在走的那根由更细的已收盘的柱合成；回放只看，不下单`,
        context: 'tooltip',
      })
    : t({
        message: `这张图在回放：K 线按回放时刻（${time}）走，不是实时行情`,
        context: 'tooltip',
      })
  return (
    <span className="kc-chart-replay" title={title}>
      {t`回放 · ${state}`}
    </span>
  )
}
