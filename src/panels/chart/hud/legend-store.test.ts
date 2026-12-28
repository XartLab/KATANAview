// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { createLegendStore } from './legend-store'
import type { LegendValues } from '../LiveChart'

/** 手动走帧的假 rAF：run() 跑掉排着的那一帧。 */
function manualFrames() {
  let queued: (() => void) | null = null
  let requested = 0
  return {
    frames: {
      request: (run: () => void) => {
        requested += 1
        queued = run
        return requested
      },
      cancel: () => {
        queued = null
      },
    },
    run: () => {
      const task = queued
      queued = null
      task?.()
    },
    requested: () => requested,
  }
}

const values = (close: number, extra: Partial<LegendValues> = {}): LegendValues => ({
  bar: { time: 1000, open: 10, high: 12, low: 9, close, volume: 5 },
  barTime: { date: '2026-10-08', clock: '03:00' },
  previousClose: 10,
  dayClose: null,
  precision: 2,
  studies: [],
  compares: {},
  latest: true,
  volume24h: null,
  ...extra,
})

describe('createLegendStore', () => {
  it('一帧里连发 10 次读数，订阅者只收到 1 次，看到最后一份', () => {
    const clock = manualFrames()
    const store = createLegendStore(clock.frames)
    const listener = vi.fn()
    store.subscribe(listener)
    for (let close = 11; close <= 20; close += 1) store.push(values(close))
    expect(listener).not.toHaveBeenCalled()
    clock.run()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.shown()?.bar.close).toBe(20)
    expect(clock.requested()).toBe(1)
  })

  it('读数没变（新对象、同内容）不通知', () => {
    const clock = manualFrames()
    const store = createLegendStore(clock.frames)
    store.push(values(11))
    clock.run()
    const listener = vi.fn()
    store.subscribe(listener)
    const before = store.shown()
    store.push(values(11))
    clock.run()
    expect(listener).not.toHaveBeenCalled()
    expect(store.shown()).toBe(before)
  })

  it('图在原地改同一根柱，也能看出变了', () => {
    const clock = manualFrames()
    const store = createLegendStore(clock.frames)
    const live = values(11)
    store.push(live)
    clock.run()
    const listener = vi.fn()
    store.subscribe(listener)
    live.bar.close = 15
    store.push(live)
    clock.run()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.shown()?.bar.close).toBe(15)
  })

  it('seen 同步给最近一次推进来的，不等帧', () => {
    const store = createLegendStore(manualFrames().frames)
    const next = values(12)
    store.push(next)
    expect(store.seen()).toBe(next)
    expect(store.shown()).toBeNull()
  })

  it('latest 在十字线停在历史上时保留上一次的最新一根，读数为 null 时清掉', () => {
    const clock = manualFrames()
    const store = createLegendStore(clock.frames)
    store.push(values(11))
    clock.run()
    store.push(values(8, { latest: false }))
    clock.run()
    expect(store.shown()?.latest).toBe(false)
    expect(store.latest()?.bar.close).toBe(11)
    store.push(null)
    clock.run()
    expect(store.shown()).toBeNull()
    expect(store.latest()).toBeNull()
  })

  it('bind 的回调每帧最多一次、内容真变了才调；解绑取消还没到的那一帧', () => {
    const clock = manualFrames()
    const store = createLegendStore(clock.frames)
    const onShown = vi.fn()
    const unbind = store.bind(onShown)
    store.push(values(11))
    store.push(values(12))
    clock.run()
    store.push(values(12))
    clock.run()
    expect(onShown).toHaveBeenCalledTimes(1)
    store.push(values(13))
    unbind()
    clock.run()
    expect(onShown).toHaveBeenCalledTimes(1)
    expect(store.shown()?.bar.close).toBe(12)
  })
})
