// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useRef } from 'react'
import { alertMirror } from '../../../connections/service/alerts-mirror'
import { useAlertBook } from '../../../connections/service/use-alert-mirror'
import { useThemeRevision } from '../../../styles/appearance'
import { usePanelHost } from '../../kit/host'
import { alertLineKey, alertOfLine, syncAlertLines, type AlertLine } from './alert-lines'
import { token } from '../appearance/css-token'
import type { ChartFeatureEnv } from '../feature-env'

/** 图上的告警线（alert-lines.ts）：跟着这个品种的告警（本机服务里的告警簿，读它的镜像）与「设置 › 告警」走；拖着松手存新价，双击打开编辑窗。 */
export function useAlertLines({ api, symbol, ctx: { openDialog } }: ChartFeatureEnv) {
  const host = usePanelHost()
  const { alerts } = useAlertBook()
  const prefs = useSelector(host.store, (state) => state.prefs.alertPrefs)
  const theme = useThemeRevision()
  const lines = useRef(new Map<string, AlertLine>())
  const mine = alerts.filter((alert) => alert.symbol === symbol && (!prefs.onlyActive || alert.status === 'active'))
  // 线只在告警的价、条件、状态、颜色变了（或换了图、换了主题）时重画；画的时候读最新的告警与回调。
  const signature = `${theme}|${prefs.lineColor}|${mine.map((alert) => `${alert.id}:${alert.price}:${alert.upper}:${alert.condition}:${alert.status}`).join(',')}`
  const sync = useEffectEvent((chart: ChartApi) => {
    const colors = {
      active: prefs.lineColor ?? token('--signal-amber', '#ffc03a'),
      inactive: token('--ink-300', '#8f887a'),
    }
    syncAlertLines(lines.current, mine, chart, colors, (id, price, edge) => {
      void host
        .alertAction({ type: 'edit', id, patch: edge === 'upper' ? { upper: price } : { price } })
        .then((result) => {
          if (result.ok) return
          // 没存上（例：已经过了到期时间、上沿拖到了下沿下面、连不上本机服务）：线放回告警原来的价，打开编辑窗，在那里能看到为什么、改了再存。
          const alert = alertMirror.get().book.alerts.find((item) => item.id === id)
          const back = edge === 'upper' ? alert?.upper : alert?.price
          if (back != null) lines.current.get(alertLineKey(id, edge))?.line.applyOptions({ price: back })
          openDialog(edge === 'upper' ? { type: 'alert', id } : { type: 'alert', id, price })
        })
    })
  })
  useEffect(() => {
    if (api) sync(api)
  }, [api, signature])
  useEffect(() => {
    if (!api) return
    return api.subscribeDblClick((event) => {
      const id = alertOfLine(event.hovered)
      // 持仓提醒不进单条编辑窗（在仓位的「设持仓提醒…」里改，#3078）。
      if (id && !alertMirror.get().book.alerts.find((alert) => alert.id === id)?.lot) openDialog({ type: 'alert', id })
    })
  }, [api, openDialog])
  // 图表一起拆掉时线不用一条条摘（引擎已经没了），只退订。
  useEffect(
    () => () => {
      for (const entry of lines.current.values()) entry.stop()
      lines.current.clear()
    },
    [api],
  )
}
