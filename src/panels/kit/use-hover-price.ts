// SPDX-License-Identifier: AGPL-3.0-only
import { createLinkHub } from '@katana-ui/react/blocks'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { scheduleAnimationFrame } from '../../time/ui-clock'
import { usePanelHost } from './host'
import type { PanelContext } from './types'

type KatanaLinkHub = ReturnType<typeof createLinkHub>

// 跨面板悬停价同步：同一联动组、同一品种的图表、订单簿、深度曲线与下单面板经 host.link 共享当前鼠标所在价。
// 高频移动时按动画帧合并（每帧最多发出一次），离开发出 null 立即收起，不进存档也不写撤销历史（ADR 0012）。

export type HoverPriceSync = {
  /** 同组同品种别的面板发来的悬停价；未进联动组或对方移出时为 null。 */
  linkedPrice: number | null
  /** 按帧合并发布本面板的悬停价（传 null 表示离开）；未进联动组或无品种时忽略。 */
  publish: (price: number | null) => void
}

export type FrameSchedule = (callback: () => void) => () => void

const defaultSchedule: FrameSchedule = (callback) => scheduleAnimationFrame(() => callback())

/**
 * 纯逻辑按帧合并器：同一动画帧内多次输入只保留最后一次，值与上次已发出相同时跳过，
 * 非有限数归一化为 null。便于在单测中独立验证每帧最多发布一次的约束。
 */
export function createHoverPriceCoalescer(
  emit: (price: number | null) => void,
  schedule: FrameSchedule = defaultSchedule,
) {
  let cancelFrame: (() => void) | null = null
  let queued = false
  let pending: number | null = null
  let sent: number | null = null

  const flush = () => {
    cancelFrame = null
    if (!queued) return
    queued = false
    if (pending === sent) return
    sent = pending
    emit(pending)
  }

  return {
    push(price: number | null) {
      const normalized = price !== null && Number.isFinite(price) ? price : null
      pending = normalized
      queued = true
      if (cancelFrame === null) {
        cancelFrame = schedule(flush)
      }
    },
    reset() {
      if (cancelFrame !== null) {
        cancelFrame()
        cancelFrame = null
      }
      queued = false
      pending = null
      if (sent !== null) {
        sent = null
        emit(null)
      }
    },
  }
}

/**
 * 按来源面板归属处理收到的 hoverPrice：鼠标直接从 A 面板滑进 B 面板时，若 A 面板同帧延迟发出的
 * at: null 晚于 B 面板的新价格到达，忽略旧来源的清空，避免把刚接手的悬停价抹掉。
 */
export function resolveIncomingHoverPrice(
  currentOwner: string | null,
  expectedSymbol: string,
  message: { source?: string; at: { symbol: string; price: number } | null },
): { changed: false } | { changed: true; owner: string | null; price: number | null } {
  const source = message.source ?? null
  if (message.at && message.at.symbol === expectedSymbol) {
    return { changed: true, owner: source, price: message.at.price }
  }
  if (source !== null && currentOwner !== null && source !== currentOwner) {
    return { changed: false }
  }
  return { changed: true, owner: null, price: null }
}

/**
 * 零重渲染的命令式悬停价通道：适合图表、市场深度、专业深度曲线等画布面板或桥接外部 Hub。
 * 收到的同组同品种悬停价直接回调 onReceive，不触发宿主组件 React 重渲染。
 */
export function useHoverPriceChannel(
  ctx: PanelContext,
  symbol: string | null,
  onReceive?: (price: number | null) => void,
): (price: number | null) => void {
  const host = usePanelHost()
  const id = ctx.instance.id
  const group = ctx.instance.group
  const active = group !== null && symbol !== null

  const lastReceivedRef = useRef<number | null>(null)
  const ownerRef = useRef<string | null>(null)
  const coalescerRef = useRef<ReturnType<typeof createHoverPriceCoalescer> | null>(null)

  const handleReceive = useEffectEvent((price: number | null) => {
    if (price === lastReceivedRef.current) return
    lastReceivedRef.current = price
    onReceive?.(price)
  })

  const emitHover = useEffectEvent((price: number | null) => {
    if (price === null) {
      host.link.publish(id, { type: 'hoverPrice', source: id, at: null })
      return
    }
    if (!active || !symbol) return
    // 本面板接手悬停：清掉此前别的面板摆来的外部悬停价，防止残留旧高亮。
    ownerRef.current = null
    handleReceive(null)
    host.link.publish(id, { type: 'hoverPrice', source: id, at: { symbol, price } })
  })

  useEffect(() => {
    if (!active || !symbol) {
      coalescerRef.current?.reset()
      coalescerRef.current = null
      ownerRef.current = null
      handleReceive(null)
      return
    }
    const coalescer = createHoverPriceCoalescer((price) => emitHover(price))
    coalescerRef.current = coalescer
    const stop = host.link.subscribe(id, (message) => {
      if (message.type !== 'hoverPrice') return
      const next = resolveIncomingHoverPrice(ownerRef.current, symbol, message)
      if (!next.changed) return
      ownerRef.current = next.owner
      handleReceive(next.price)
    })
    return () => {
      stop()
      coalescer.reset()
      if (coalescerRef.current === coalescer) coalescerRef.current = null
      ownerRef.current = null
      handleReceive(null)
    }
  }, [active, group, host, id, symbol])

  return useCallback((price: number | null) => {
    coalescerRef.current?.push(price)
  }, [])
}

export function useHoverPrice(ctx: PanelContext, symbol: string | null): HoverPriceSync {
  const [linkedPrice, setLinkedPrice] = useState<number | null>(null)
  const publish = useHoverPriceChannel(ctx, symbol, setLinkedPrice)
  const active = ctx.instance.group !== null && symbol !== null
  return { linkedPrice: active ? linkedPrice : null, publish }
}

/**
 * 桥接 host.link 与 @katana-ui/react/blocks 的 LinkHub：
 * 让原生 KatanaUI 区块（OrderTicket、精简模式 DepthChart）直接通过 <LinkGroupProvider> 参与全工作区悬停价联动，
 * 避免重复实现渲染逻辑，同时防止双向回声且不触发宿主 React 重渲染。
 */
export function useKatanaHoverHub(
  ctx: PanelContext,
  symbol: string | null,
): { hub: KatanaLinkHub; dataLink: string | undefined } {
  const group = ctx.instance.group
  const [hub] = useState<KatanaLinkHub>(() => createLinkHub())
  const syncingRef = useRef(false)
  const localHoverRef = useRef<number | null>(null)
  const dataLink = group !== null && symbol !== null ? `${group}:${symbol}` : undefined

  const publish = useHoverPriceChannel(ctx, symbol, (price) => {
    if (!dataLink) return
    // 本面板自身正在发出本地悬停价时，外部通道清零不得覆盖本地 hub，否则移出面板时 hub 见不到变化而发不出清空。
    if (price === null && localHoverRef.current !== null) return
    if (price !== null) localHoverRef.current = null
    syncingRef.current = true
    hub.set(dataLink, { hoverPrice: price })
    syncingRef.current = false
  })

  useEffect(() => {
    if (!dataLink) return
    const stop = hub.subscribe(dataLink, (changed) => {
      if (syncingRef.current || !changed.includes('hoverPrice')) return
      const next = hub.get(dataLink).hoverPrice ?? null
      localHoverRef.current = next
      publish(next)
    })
    return () => {
      stop()
      localHoverRef.current = null
      syncingRef.current = true
      hub.set(dataLink, { hoverPrice: null })
      syncingRef.current = false
    }
  }, [dataLink, hub, publish])

  return { hub, dataLink }
}
