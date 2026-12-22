// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from 'react'
import { useReplay } from '../../../connections/sources/data-sources'
import { replayFollows, replayTime } from '../../../connections/sources/replay'
import type { ChartFeatureEnv } from '../feature-env'

/**
 * 回放时这张图的「现在」是回放时刻，不是真实时钟：十字线时间标签下面的「5 天 8 小时前」以它为基准（回放里写「3 年前」就错了）。
 * 回放时刻随墙上时间一步步走（replayTime），所以交给引擎一个函数，每帧现算，不在这里按秒刷新。没在回放（或不跟这段回放）时还给墙上时间。
 */
export function useReplayClock({ api, ctx }: ChartFeatureEnv) {
  const id = ctx.instance.id
  const replay = useReplay()
  const mine = replayFollows(replay, id) ? replay : null
  useEffect(() => {
    api?.setNow(mine ? () => replayTime(mine, Date.now()) : null)
  }, [api, mine])
}
