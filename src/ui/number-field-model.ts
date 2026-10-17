// 数字框的取值规则（纯函数，组件与单测共用）。
// 拖动改值的约定：按住数字框左右拖，向右变大、向左变小；Shift 精细、Alt 粗调。
// 出处（2026-10-17 读）：Figma 论坛的官方答复说拖动数值时按 Option / Alt 是更精细（forum.figma.com 「option drag to change values is
// inconsistent」），Blender 的数字框也是 Shift 精调（Blender 手册 Input Fields 页，这次读取失败，写法待核对）。
// 两家都是「修饰键 = 精细」；粗调没有共同约定，这里取 Alt（Mac 上 Ctrl + 点击会变成右键，不能用）。灵敏度是 Claude 定的：
// 常速 4px 一档，精细 16px 一档，粗调一次十档。

/** 常速：每拖多少像素改一档（一档 = step）。 */
export const SCRUB_PX_PER_STEP = 4
/** Shift 精细：同样的手劲走得更慢。 */
export const SCRUB_FINE_PX_PER_STEP = 16
/** Alt 粗调：每「一格」改十档。 */
export const SCRUB_COARSE_STEPS = 10
/** 按下去后挪过这么多像素才算拖动，之前的是点击（点进去打字）。 */
export const SCRUB_THRESHOLD_PX = 3

export type ScrubKeys = { shift: boolean; alt: boolean }
export type ScrubMode = 'normal' | 'fine' | 'coarse'

export type Range = { min?: number; max?: number; step: number }

/** 同时按了：Shift 优先（要精细的人不想被粗调带跑）。 */
export const scrubMode = (keys: ScrubKeys): ScrubMode => (keys.shift ? 'fine' : keys.alt ? 'coarse' : 'normal')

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
  const pixels = mode === 'fine' ? SCRUB_FINE_PX_PER_STEP : SCRUB_PX_PER_STEP
  const steps = Math.trunc(dx / pixels) * (mode === 'coarse' ? SCRUB_COARSE_STEPS : 1)
  return snapTo(start + steps * range.step, range)
}

/** 上下方向键 / PageUp、PageDown：direction 为 1 是变大；Alt 与拖动一样是十档；PageUp / PageDown 总是十档。 */
export function nudged(value: number, direction: 1 | -1, keys: ScrubKeys, range: Range, page = false): number {
  const steps = page || keys.alt ? SCRUB_COARSE_STEPS : 1
  return snapTo(value + direction * steps * range.step, range)
}

/** 打字时的值：不是数（空串、只有负号、字母）返回 null，是数就夹进范围（不对齐步长：打字的人说了算）。 */
export function typed(text: string, range: Pick<Range, 'min' | 'max'>): number | null {
  if (text.trim() === '') return null
  const next = Number(text)
  return Number.isFinite(next) ? clampTo(next, range) : null
}
