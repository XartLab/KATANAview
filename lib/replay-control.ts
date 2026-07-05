// ReplayControlBar 纯逻辑层（issue #18）——倍速表 / 标签格式化 / 挂钟辅助函数。
// 组件文件（components/terminal/replay-control-bar.tsx）只做渲染 + 事件转发，
// 不重复这里的判断逻辑，方便 vitest 直接测纯函数不必挂载 DOM。
//
// 单一主时钟原则：本模块不持有任何计时器/状态，全部倍速切换最终都落到
// lib/kd-feed.ts 的 setClockSpeed（生产路径）与 enterReplay/pauseReplay/stepReplay/
// seekReplayToSeq（回放路径），这里只提供"UI 需要的常量表 + 纯函数换算"。

/** ReplayControlBar 倍速档位——issue #18 验收标准列出的固定集合，UI 按钮组按此顺序渲染 */
export const REPLAY_SPEEDS = [0.5, 1, 2, 5, 8] as const

export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number]

/** 是否为合法的倍速档位（供 rebind/外部输入校验，避免拖进度条/命令行传入越界值） */
export function isValidReplaySpeed(x: number): x is ReplaySpeed {
  return (REPLAY_SPEEDS as readonly number[]).includes(x)
}

/** 倍速显示格式化：1 → '1x'，0.5 → '0.5x'，与 SourceStatusBar 既有 CLOCK 徽章格式（toFixed(1)）不同——
 * 回放条按钮组用整数倍速时不展示多余的 '.0'，更贴近播放器 UI 惯例（1x 而非 1.0x）。 */
export function formatReplaySpeed(x: number): string {
  const rounded = Math.round(x * 10) / 10
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}x`
}

/** 由当前 seq 与目标 seq 差值换算成人类可读的"快进 N 帧"提示文案，供状态栏反馈使用 */
export function describeSeek(fromSeq: number, toSeq: number): string {
  const delta = toSeq - fromSeq
  if (delta <= 0) return '目标位置早于或等于当前位置，未快进'
  return `快进 ${delta} 帧 → seq ${toSeq}`
}

/** 进度条百分比换算：0 = 起点，100 = 已知回放窗口终点。windowSize<=0 时钳为 0，避免除零/负值 */
export function seqToProgressPct(currentSeq: number, startSeq: number, windowSize: number): number {
  if (windowSize <= 0) return 0
  const pct = ((currentSeq - startSeq) / windowSize) * 100
  return Math.max(0, Math.min(100, pct))
}

/** 进度条百分比 → 目标 seq（拖动进度条时的反向换算），四舍五入到整数 seq */
export function progressPctToSeq(pct: number, startSeq: number, windowSize: number): number {
  const clamped = Math.max(0, Math.min(100, pct))
  return Math.round(startSeq + (clamped / 100) * windowSize)
}
