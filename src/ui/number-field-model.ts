// 数字框的取值规则（纯函数，组件与单测共用）。
// 拖动改值的约定：按住数字框左右拖，向右变大、向左变小；Shift 粗调（一格 ×10），Alt 精调（一格 ×0.1）；方向键同理。
// 出处：网页里拖数值的主流做法是 Figma 的（Alt / Option 拖动是更精细，Figma 论坛的官方答复，forum.figma.com 「option drag to change
// values is inconsistent」，2026-10-17 读）；Shift 粗调 ×10 是主会话照 Figma 的方向键约定定的（原文未读）。灵敏度是 Claude 定的：
// 常速 4px 一档。粗调不用 Ctrl（Mac 上 Ctrl + 点击会变成右键）。

/** 常速：每拖多少像素改一档（一档 = step）。 */
export const SCRUB_PX_PER_STEP = 4
/** 精调时步长已经是整数（不能再切成十分之一）：改成每拖这么多像素才走一档，速度同样是常速的十分之一。 */
export const SCRUB_SLOW_PX_PER_STEP = 40
/** Shift 粗调：一格改十档。 */
export const SCRUB_COARSE_STEPS = 10
/** Alt 精调：小数步长的一格是步长的十分之一。 */
export const SCRUB_FINE_DIVISOR = 10
/** 按下去后挪过这么多像素才算拖动，之前的是点击（点进去打字）。 */
export const SCRUB_THRESHOLD_PX = 3

export type ScrubKeys = { shift: boolean; alt: boolean }
export type ScrubMode = 'normal' | 'fine' | 'coarse'

export type Range = { min?: number; max?: number; step: number }

/** 同时按了：Alt 优先（要精调的人不想被粗调带跑）。 */
export const scrubMode = (keys: ScrubKeys): ScrubMode => (keys.alt ? 'fine' : keys.shift ? 'coarse' : 'normal')

/**
 * 这个模式下一格走多少、要拖多少像素、结果对齐到哪个网格。
 * 精调：步长小于 1（小数框）时一格是步长的十分之一；步长是整数的框（根数、像素、百分比）仍按整数走，只是慢十倍（拖 40px 一档），
 * 免得整数设置被调出 0.1 这种存不进去的值。
 */
export function stepPlan(mode: ScrubMode, step: number): { px: number; increment: number; grid: number } {
  if (mode === 'coarse') return { px: SCRUB_PX_PER_STEP, increment: step * SCRUB_COARSE_STEPS, grid: step }
  if (mode === 'fine')
    return step < 1
      ? { px: SCRUB_PX_PER_STEP, increment: step / SCRUB_FINE_DIVISOR, grid: step / SCRUB_FINE_DIVISOR }
      : { px: SCRUB_SLOW_PX_PER_STEP, increment: step, grid: step }
  return { px: SCRUB_PX_PER_STEP, increment: step, grid: step }
}

/** 夹进范围。 */
export const clampTo = (value: number, { min, max }: Pick<Range, 'min' | 'max'>): number =>
  Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value))

/** 夹进范围、对齐到步长的整数倍（浮点步长去掉 0.1 + 0.2 之类的尾巴）。 */
export function snapTo(value: number, range: Range): number {
  const aligned = Number((Math.round(value / range.step) * range.step).toFixed(10))
  return clampTo(aligned, range)
}

/** 从 start 开始，水平拖了 dx 像素（向右为正）之后的值。 */
export function scrubbed(start: number, dx: number, mode: ScrubMode, range: Range): number {
  const { px, increment, grid } = stepPlan(mode, range.step)
  return snapTo(start + Math.trunc(dx / px) * increment, { ...range, step: grid })
}

/** 上下方向键 / PageUp、PageDown：direction 为 1 是变大；Shift 与拖动一样是十档，Alt 是精调；PageUp / PageDown 总是十档。 */
export function nudged(value: number, direction: 1 | -1, keys: ScrubKeys, range: Range, page = false): number {
  const { increment, grid } = stepPlan(page ? 'coarse' : scrubMode(keys), range.step)
  return snapTo(value + direction * increment, { ...range, step: grid })
}

/** 打字时的值：不是数（空串、只有负号、字母）返回 null，是数就夹进范围（不对齐步长：打字的人说了算）。 */
export function typed(text: string, range: Pick<Range, 'min' | 'max'>): number | null {
  if (text.trim() === '') return null
  const next = Number(text)
  return Number.isFinite(next) ? clampTo(next, range) : null
}
