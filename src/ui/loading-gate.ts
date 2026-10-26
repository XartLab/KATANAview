// SPDX-License-Identifier: AGPL-3.0-only

// 「加载中」的延迟闸门：开始等以后 delay 毫秒内到了不出骨架（免得一闪），超过了才出。
// 参照 Kobra Skeleton（kobra.systems/components/skeleton，2026-10-26 读自其页面）：只取量（延迟之后出、出过才揭示），不搬代码。
// 纯定时器逻辑，不碰 React：组件只负责把 onShow 接到 state 上，规则本身用假计时器测。

/** 开始等以后多久才出骨架。 */
export const LOADING_DELAY_MS = 500

export type LoadingGate = {
  /** 停止等待（内容到了或组件卸载）。返回骨架是否真的出现过：出过才揭示，没出过内容直接出现。 */
  stop(): boolean
}

export function startLoadingGate(delay: number, onShow: () => void): LoadingGate {
  let shown = false
  const timer = setTimeout(() => {
    shown = true
    onShow()
  }, delay)
  return {
    stop() {
      clearTimeout(timer)
      return shown
    },
  }
}

/** 骨架每行的宽度（占容器的百分比）：第一行 40%，最后一行 70%，中间满宽；只有一行时取 70%。 */
export function skeletonWidths(lines: number): number[] {
  const count = Math.min(12, Math.max(1, Math.floor(lines)))
  return Array.from({ length: count }, (_, i) => (i === 0 && count > 1 ? 40 : i === count - 1 ? 70 : 100))
}
