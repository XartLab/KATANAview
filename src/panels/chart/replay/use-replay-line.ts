// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useRef } from 'react'
import { useReplay } from '../../../connections/sources/data-sources'
import { replayFollows } from '../../../connections/sources/replay'
import { usePanelHost } from '../../kit/host'
import { token } from '../appearance/css-token'
import type { ChartFeatureEnv } from '../feature-env'
import { replayLine, scissorsCursor, type ReplayLine } from './replay-line'
import { useReplayMode } from '../../kit/replay/replay-mode'
import { beginReplay } from './replay-session'

/**
 * 回放的蓝色竖线与剪刀（replay-line.ts）：选起点时线跟着鼠标、点一根 K 线就从那里开始；回放开着时起点那一根上有一条线
 * （跟着回放走的图都有）。
 */
export function useReplayLine({ api, ctx }: ChartFeatureEnv) {
  const host = usePanelHost()
  const mode = useReplayMode()
  const replay = useReplay()
  const id = ctx.instance.id
  const picking = mode?.owner === id && mode.pick
  const start = replayFollows(replay, id) ? replay.start : null
  const line = useRef<ReplayLine | null>(null)
  const pick = useEffectEvent((time: number) => beginReplay(ctx, host, time))
  useEffect(() => {
    if (!api) return
    const color = () => token('--signal-blue', '#4fa3ff')
    const primitive = replayLine(color, () => scissorsCursor(color()))
    line.current = primitive
    const detach = api.attachPrimitive(primitive)
    const stop = api.subscribeCrosshair((event) => {
      if (!event.external) primitive.hover(event.index)
    })
    return () => {
      stop()
      detach()
      line.current = null
    }
  }, [api])
  useEffect(() => {
    line.current?.set({ start, picking })
  }, [api, start, picking])
  useEffect(() => {
    if (!api || !picking) return
    return api.subscribeClick((event) => {
      if (event.time !== null) pick(event.time)
    })
  }, [api, picking])
}
