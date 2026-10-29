// SPDX-License-Identifier: AGPL-3.0-only

// 工具条什么时候该重量宽度（#1418）：只在容器或某个工具槽的尺寸真的变了才量，量的动作合到下一帧。
// 不盯文字：行情每笔都改工具条上的读数，盯文字就是每笔强制一次同步布局（读 offsetWidth）；文字变了宽度没变，ResizeObserver 不会来。

export interface ToolbarWatch {
  /** 登记当前的工具槽（每次渲染后调；已盯着的不重复登记，不在了的放掉）。 */
  track(slots: readonly Element[]): void
  stop(): void
}

export function watchToolbar(
  container: Element,
  measure: () => void,
  frame: { request: typeof requestAnimationFrame; cancel: typeof cancelAnimationFrame } = {
    request: (callback) => requestAnimationFrame(callback),
    cancel: (handle) => cancelAnimationFrame(handle),
  },
): ToolbarWatch {
  let pending: number | undefined
  const schedule = () => {
    if (pending !== undefined) return
    pending = frame.request(() => {
      pending = undefined
      measure()
    })
  }
  const observer = new ResizeObserver(schedule)
  observer.observe(container)
  const watched = new Set<Element>()
  return {
    track(slots) {
      const next = new Set(slots)
      for (const slot of watched) {
        if (next.has(slot)) continue
        observer.unobserve(slot)
        watched.delete(slot)
      }
      for (const slot of next) {
        if (watched.has(slot)) continue
        observer.observe(slot)
        watched.add(slot)
      }
    },
    stop() {
      observer.disconnect()
      watched.clear()
      if (pending !== undefined) frame.cancel(pending)
      pending = undefined
    },
  }
}
