// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { watchToolbar } from './toolbar-watch'

// 没有 DOM 的环境里用假的观察器：假 ResizeObserver 记下回调，测试手动触发「尺寸变了」；
// 假 MutationObserver 记下每个被建出来的实例，测试手动触发「文字变了」。工具条若又去盯文字，文字变了就会量，这里就红。
class FakeResizeObserver {
  static all: FakeResizeObserver[] = []
  observed = new Set<unknown>()
  readonly callback: () => void
  constructor(callback: () => void) {
    this.callback = callback
    FakeResizeObserver.all.push(this)
  }
  observe(target: unknown) {
    this.observed.add(target)
  }
  unobserve(target: unknown) {
    this.observed.delete(target)
  }
  disconnect() {
    this.observed.clear()
  }
}
class FakeMutationObserver {
  static all: FakeMutationObserver[] = []
  readonly callback: () => void
  constructor(callback: () => void) {
    this.callback = callback
    FakeMutationObserver.all.push(this)
  }
  observe() {}
  disconnect() {}
}

describe('工具条什么时候重量宽度', () => {
  let queued: Array<() => void> = []
  const frame = {
    request: ((callback: () => void) => queued.push(callback)) as unknown as typeof requestAnimationFrame,
    cancel: ((handle: number) => {
      queued[handle - 1] = () => {}
    }) as unknown as typeof cancelAnimationFrame,
  }
  const flushFrame = () => {
    const run = queued
    queued = []
    run.forEach((callback) => callback())
  }
  // 假文字变化：所有建出来的 MutationObserver 都收到通知。
  const changeText = () => FakeMutationObserver.all.forEach((observer) => observer.callback())
  const resize = () => FakeResizeObserver.all.forEach((observer) => observer.callback())

  beforeEach(() => {
    queued = []
    FakeResizeObserver.all = []
    FakeMutationObserver.all = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.stubGlobal('MutationObserver', FakeMutationObserver)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('文字变了但尺寸没变：量 0 次', () => {
    const measure = vi.fn()
    const watch = watchToolbar({} as Element, measure, frame)
    watch.track([{} as Element])
    for (let tick = 0; tick < 50; tick++) changeText()
    flushFrame()
    expect(measure).toHaveBeenCalledTimes(0)
  })

  it('容器变窄：量 1 次，同一帧里来几次尺寸变化也只量一次，量在下一帧而不在回调里', () => {
    const measure = vi.fn()
    watchToolbar({} as Element, measure, frame)
    resize()
    resize()
    expect(measure).toHaveBeenCalledTimes(0)
    flushFrame()
    expect(measure).toHaveBeenCalledTimes(1)
    flushFrame()
    expect(measure).toHaveBeenCalledTimes(1)
  })

  it('工具槽自己变宽也量；放掉的槽不再盯，同一个槽不重复登记', () => {
    const measure = vi.fn()
    const watch = watchToolbar({} as Element, measure, frame)
    const a = {} as Element
    const b = {} as Element
    watch.track([a, b])
    watch.track([a, b])
    const observer = FakeResizeObserver.all[0]!
    expect(observer.observed.size).toBe(3)
    watch.track([a])
    expect(observer.observed.has(b)).toBe(false)
    expect(observer.observed.size).toBe(2)
  })

  it('停掉以后排着的那一次也不量', () => {
    const measure = vi.fn()
    const watch = watchToolbar({} as Element, measure, frame)
    resize()
    watch.stop()
    flushFrame()
    expect(measure).toHaveBeenCalledTimes(0)
  })
})
