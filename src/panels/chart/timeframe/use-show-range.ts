// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react'
import { usePanelHost } from '../../kit/host'
import { instanceFocus } from '../../kit/order/instance-focus'
import { clearTradeFocus } from '../../kit/order/trade-focus'
import type { ChartFeatureEnv } from '../feature-env'
import { setFocusedTrip } from '../trade/focused-trip'
import type { LinkMessage } from '../../kit/link-bus'
import { showSymbolRange, viewOf } from './go-to'

// 面板动作 showRange 的收件端（日志的「在图上看」、window.katana 的 panelAction）：宿主经联动通道（link-bus 的 show）递来「摆到某品种的某一段」，
// 这里转给 go-to.ts：图已经是这个品种就摆，不是就等换了品种的新连接 ready 再摆。视图状态，不存档。
export function useShowRange({ ctx }: ChartFeatureEnv) {
  const host = usePanelHost()
  const id = ctx.instance.id
  // 摆的时候再读设置：周期和时区是那时的
  const latest = useRef(ctx)
  useEffect(() => {
    latest.current = ctx
  })
  useEffect(() => {
    const handle = (message: LinkMessage) => {
      if (message.type !== 'show') return
      // 聚焦的那一笔跟着这次 showRange 换：带 trip 就设，不带就清（见 focused-trip.ts）
      if (message.trip) clearTradeFocus(latest.current.workspaceId, id)
      const reviewKey = instanceFocus(host, latest.current)?.reviewKey
      setFocusedTrip(id, message.trip ? { trip: message.trip, symbol: message.symbol, reviewKey } : null)
      showSymbolRange(id, message.symbol, message.from, message.to, () =>
        viewOf(latest.current.settings, latest.current.instance.symbol),
      )
    }
    const off = host.link.subscribe(id, handle)
    // 投来时这张图还没挂上（刚开的、藏在别的标签后的）：挂上以后取走存着的那一条，第一次就到位。
    const held = host.link.takeShow(id)
    if (held) handle(held)
    return off
  }, [host, id])
}
