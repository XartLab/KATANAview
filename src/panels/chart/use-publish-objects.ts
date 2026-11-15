// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { publishChartObjects, type ChartDrawingOps } from '../kit/chart-objects'
import type { PanelContext } from '../kit/types'
import {
  dissolveGroup,
  groupMembers,
  liveDrawings,
  patchDrawing,
  patchDrawings,
  removeDrawing,
  removeDrawings,
  renameGroup,
  selectDrawing,
  subscribeDrawings,
} from './chart-drawings'
import { objectRows } from './object-rows'
import { timeframeLabel } from './shared'

/** 这张图现在的绘图；画了、改了、删了、换了品种就重渲染。 */
export function useLiveDrawings(panel: string) {
  return useSyncExternalStore(
    (listener) => subscribeDrawings(panel, listener),
    () => liveDrawings(panel),
    () => liveDrawings(panel),
  )
}

export function drawingOps(panel: string): ChartDrawingOps {
  return {
    patch: (id, patch) => patchDrawing(panel, id, patch),
    remove: (id) => removeDrawing(panel, id),
    select: (id) => selectDrawing(panel, id),
    groups: {
      select: (name) => selectDrawing(panel, groupMembers(panel, name)),
      patch: (name, patch) => patchDrawings(panel, groupMembers(panel, name), patch),
      remove: (name) => removeDrawings(panel, groupMembers(panel, name)),
      rename: (from, to) => renameGroup(panel, from, to),
      dissolve: (name) => dissolveGroup(panel, name),
    },
  }
}

/** 把这张图的对象树行登记到 kit/chart-objects（对象树面板读它）；图表卸下时撤掉。 */
export function usePublishObjects(ctx: PanelContext) {
  const { id, symbol, config } = ctx.instance
  const drawings = useLiveDrawings(id)
  const timeframe = timeframeLabel(ctx)
  const rows = useMemo(
    () => objectRows(symbol, timeframe, config.layers, drawings),
    [symbol, timeframe, config.layers, drawings],
  )
  const ops = useMemo(() => drawingOps(id), [id])
  useEffect(() => {
    publishChartObjects(id, { rows, drawings: ops })
  }, [id, rows, ops])
  useEffect(() => () => publishChartObjects(id, null), [id])
}
