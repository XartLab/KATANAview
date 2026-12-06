// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { setFocusedRange } from './focused-range'
import { setFocusedTrip } from './focused-trip'
import { showSymbolRange, viewOf } from './go-to'

// 面板动作 showRange 的收件端（日志的「在图上看」、window.katana 的 panelAction、历史牛股点一行）：挂在 ChartBody（图没选品种时也在）。宿主经联动通道（link-bus 的 show）递来「摆到某品种的某一段」，
// 这里转给 go-to.ts：图已经是这个品种就摆，不是就等换了品种的新连接 ready 再摆。视图状态，不存档。
export function useShowRange(ctx: PanelContext) {
  const host = usePanelHost()
  const id = ctx.instance.id
  // 摆的时候再读设置：周期和时区是那时的
  const latest = useRef(ctx)
  useEffect(() => {
    latest.current = ctx
  })
  useEffect(
    () =>
      host.link.subscribe(id, (message) => {
        if (message.type === 'show') {
          // 聚焦的那一笔跟着这次 showRange 换：带 trip 就设，不带就清（见 focused-trip.ts）
          setFocusedTrip(id, message.trip ? { trip: message.trip, symbol: message.symbol } : null)
          // 不带交易的一段（历史牛股点一行等）铺一层淡色框出来（focused-range.ts）；带交易的由那一笔的矩形标出，不再叠一层。
          setFocusedRange(id, message.trip ? null : { symbol: message.symbol, from: message.from, to: message.to })
          showSymbolRange(id, message.symbol, message.from, message.to, () =>
            viewOf(latest.current.settings, latest.current.instance.symbol),
          )
        }
      }),
    [host, id],
  )
}
