// SPDX-License-Identifier: AGPL-3.0-only
// 统一界面时钟（#3737 E3，时钟抽象与虚拟时钟推进思路参照 stencil-hq/tern，MIT）：
// 界面里的「现在」、周期定时器与动画帧一律经这里读，默认直接委派给系统时钟（行为与动效不变）；
// 测试与可复现截图安装虚拟时钟后，所有调用方共享同一条确定性时间轴。不碰 React 与 DOM，主线程、Worker、Node 都能引。

export interface UiClock {
  now(): number
  setInterval(callback: () => void, ms: number): () => void
  requestAnimationFrame(callback: (timestamp: number) => void): () => void
}

export interface VirtualUiClock extends UiClock {
  setTime(ms: number): void
  advance(ms: number): void
  flushAnimationFrames(): void
  pendingIntervals(): number
  pendingAnimationFrames(): number
}

export const SYSTEM_UI_CLOCK: UiClock = {
  now: () => Date.now(),
  setInterval: (callback, ms) => {
    const id = globalThis.setInterval(callback, ms)
    return () => {
      globalThis.clearInterval(id)
    }
  },
  requestAnimationFrame: (callback) => {
    const id = globalThis.requestAnimationFrame(callback)
    return () => {
      globalThis.cancelAnimationFrame(id)
    }
  },
}

let activeClock: UiClock = SYSTEM_UI_CLOCK

/** 统一界面时钟的当前时间戳（毫秒 epoch）。 */
export const uiNow = (): number => activeClock.now()

/** 在统一界面时钟上注册周期任务，返回取消函数。 */
export const scheduleInterval = (callback: () => void, ms: number): (() => void) =>
  activeClock.setInterval(callback, ms)

/** 在统一界面时钟上预约下一动画帧，返回取消函数。 */
export const scheduleAnimationFrame = (callback: (timestamp: number) => void): (() => void) =>
  activeClock.requestAnimationFrame(callback)

/** 替换当前线程的统一界面时钟，返回幂等的还原函数。 */
export function setUiClock(clock: UiClock): () => void {
  const previous = activeClock
  activeClock = clock
  let restored = false
  return () => {
    if (restored) return
    restored = true
    activeClock = previous
  }
}

/** 还原回系统时钟（单测 afterEach 清理用）。 */
export function resetUiClock(): void {
  activeClock = SYSTEM_UI_CLOCK
}

interface IntervalEntry {
  id: number
  period: number
  nextAt: number
  callback: () => void
  active: boolean
}

interface FrameEntry {
  id: number
  callback: (timestamp: number) => void
  active: boolean
}

/** 创建可确定性推进的虚拟界面时钟：按时间顺序触发到期定时器与固定步长动画帧。 */
export function createVirtualUiClock(initialMs = 0, frameMs = 16): VirtualUiClock {
  if (!Number.isFinite(initialMs)) throw new RangeError('虚拟时钟初始时间必须是有限数字')
  if (!Number.isFinite(frameMs) || frameMs <= 0) throw new RangeError('虚拟时钟帧步长必须大于 0')

  let currentMs = initialMs
  let nextId = 1
  let nextFrameAt: number | null = null
  const intervals = new Map<number, IntervalEntry>()
  const frames = new Map<number, FrameEntry>()

  const flushFramesAt = (atMs: number) => {
    if (frames.size === 0) {
      nextFrameAt = null
      return
    }
    const batch = [...frames.values()].sort((a, b) => a.id - b.id)
    frames.clear()
    nextFrameAt = null
    for (const entry of batch) {
      if (!entry.active) continue
      entry.active = false
      entry.callback(atMs)
    }
  }

  return {
    now: () => currentMs,

    setInterval(callback, ms) {
      const period = Number.isFinite(ms) && ms > 0 ? ms : 1
      const id = nextId++
      const entry: IntervalEntry = {
        id,
        period,
        nextAt: currentMs + period,
        callback,
        active: true,
      }
      intervals.set(id, entry)
      return () => {
        entry.active = false
        intervals.delete(id)
      }
    },

    requestAnimationFrame(callback) {
      const id = nextId++
      const entry: FrameEntry = { id, callback, active: true }
      frames.set(id, entry)
      if (nextFrameAt === null || nextFrameAt <= currentMs) {
        nextFrameAt = currentMs + frameMs
      }
      return () => {
        entry.active = false
        frames.delete(id)
        if (frames.size === 0) nextFrameAt = null
      }
    },

    setTime(ms) {
      if (!Number.isFinite(ms)) throw new RangeError('虚拟时钟目标时间必须是有限数字')
      currentMs = ms
      nextFrameAt = frames.size > 0 ? currentMs + frameMs : null
    },

    flushAnimationFrames() {
      flushFramesAt(currentMs)
    },

    advance(deltaMs) {
      if (!Number.isFinite(deltaMs) || deltaMs < 0) throw new RangeError('虚拟时钟不能向回推进')
      const target = currentMs + deltaMs

      while (true) {
        let earliestInterval: IntervalEntry | null = null
        for (const entry of intervals.values()) {
          if (!entry.active) continue
          if (
            earliestInterval === null ||
            entry.nextAt < earliestInterval.nextAt ||
            (entry.nextAt === earliestInterval.nextAt && entry.id < earliestInterval.id)
          ) {
            earliestInterval = entry
          }
        }

        const intervalDue = earliestInterval !== null && earliestInterval.nextAt <= target
        const frameDue = frames.size > 0 && nextFrameAt !== null && nextFrameAt <= target

        if (!intervalDue && !frameDue) break

        if (
          frameDue &&
          nextFrameAt !== null &&
          (!intervalDue || (earliestInterval !== null && nextFrameAt <= earliestInterval.nextAt))
        ) {
          currentMs = nextFrameAt
          flushFramesAt(currentMs)
        } else if (earliestInterval !== null) {
          currentMs = earliestInterval.nextAt
          earliestInterval.nextAt += earliestInterval.period
          earliestInterval.callback()
        }
      }

      currentMs = target
    },

    pendingIntervals: () => intervals.size,
    pendingAnimationFrames: () => frames.size,
  }
}
