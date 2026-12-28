// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import type { LegendValues } from '../LiveChart'

// 图例读数的小 store（#1417）。行情每来一笔，图都会读一份新的读数；读数不放在 ChartBody 的状态里，
// 免得每笔都让整个图表面板（绘图栏、工具条、各个弹层）跟着重渲染。这里按帧合并：同一帧里推多次只发最后一次，
// 内容没变就不通知；只有显示读数的几个组件订阅它。
// 设计参照 Vela 0.9.1（2026-10-28 读源码）：读数在画帧时算，没变的不碰 DOM。只学设计，没搬代码。

export type LegendStore = {
  /** 图那头每读一份读数就推进来；只记下，下一帧才通知。 */
  push: (values: LegendValues | null) => void
  /** 最近一次推进来的读数（同步，不等帧）：读数模式、「问 Agent」要的是十字线事件刚发出的那一根。 */
  seen: () => LegendValues | null
  /** 屏幕上现在显示的读数（上一帧合并后的结果）。 */
  shown: () => LegendValues | null
  /** 屏幕上现在显示的最新一根：十字线停在历史上时保留上一次的最新一根，没连接（读数是 null）时清掉。 */
  latest: () => LegendValues | null
  subscribe: (listener: () => void) => () => void
  /** 接上「读数变了」的回调（每帧最多一次、内容真变了才调）；返回的解绑函数同时取消还没到的那一帧。 */
  bind: (onShown: (values: LegendValues | null) => void) => () => void
}

type Frames = {
  request: (run: () => void) => number
  cancel: (handle: number) => void
}

const animationFrames: Frames = {
  request: (run) => requestAnimationFrame(run),
  cancel: (handle) => cancelAnimationFrame(handle),
}

/** 纯数据（对象、数组、数）的逐项比较；读数里没有函数、环、Map。 */
function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every((key) => key in right && sameData(left[key], right[key]))
}

/**
 * 两份读数显示出来的内容一样吗。柱对象是图在原地改的（收盘、最高、成交量逐笔写回同一个对象），所以 store 里存的是柱的浅拷贝，
 * 比的是拷贝上的数；柱里的 priceVolumes 这类大表读数不显示，只比引用。
 */
function sameValues(a: LegendValues | null, b: LegendValues | null): boolean {
  if (a === null || b === null) return a === b
  const { bar: barA, ...restA } = a
  const { bar: barB, ...restB } = b
  return sameData(barA, barB) && sameData(restA, restB)
}

export function createLegendStore(frames: Frames = animationFrames): LegendStore {
  let seen: LegendValues | null = null
  let shown: LegendValues | null = null
  let latest: LegendValues | null = null
  let pending: LegendValues | null = null
  let handle: number | null = null
  let onShown: ((values: LegendValues | null) => void) | null = null
  const listeners = new Set<() => void>()

  const flush = () => {
    handle = null
    if (sameValues(shown, pending)) return
    shown = pending === null ? null : { ...pending, bar: { ...pending.bar } }
    if (shown === null || shown.latest) latest = shown
    onShown?.(shown)
    for (const listener of listeners) listener()
  }

  return {
    push(values) {
      seen = values
      pending = values
      if (handle === null) handle = frames.request(flush)
    },
    seen: () => seen,
    shown: () => shown,
    latest: () => latest,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    bind(callback) {
      onShown = callback
      return () => {
        if (onShown === callback) onShown = null
        if (handle !== null) {
          frames.cancel(handle)
          handle = null
        }
      }
    },
  }
}

/** 订阅屏幕上显示的读数。 */
export const useLegendShown = (store: LegendStore): LegendValues | null =>
  useSyncExternalStore(store.subscribe, store.shown, store.shown)

/** 订阅最新一根的读数（读屏摘要用）。 */
export const useLegendLatest = (store: LegendStore): LegendValues | null =>
  useSyncExternalStore(store.subscribe, store.latest, store.latest)
