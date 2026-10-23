// SPDX-License-Identifier: AGPL-3.0-only
// 热力图的视图状态与操作：纯函数，画家拿它算每一帧看哪一段时间、哪一段价位。
// 照 ATAS Web 的实测（2026-10-07，见 #32 的对照记录）与用户确认的取舍：
// - 默认看 120 秒、每档 40 像素；跟随实时时「现在」在画面宽度 85% 处，右边留给当前盘口往右延伸。
// - 热力区滚轮缩放时间，三格约 1.15 倍。锚点：跟随实时时以「现在」为锚（「现在」线不动），离开实时后以光标为锚（用户确认）。
// - 价格轴上滚轮缩放价格（每档像素），三格约 1.15 倍；不退出跟随。
// - 横向拖过 4 像素才算拖时间，这时退出跟随；只上下拖只改价格，不退出跟随。
// - 回到实时只靠明确的操作（按钮、双击热力区），拖回最右边不自动跟随（用户确认）。回到实时保留缩放、不把价格硬拉回中间
//   （照 ATAS），只重新打开「价格跟随」。
// - 价格跟随是我们加的：跟随实时、又没手动挪过价格时，中间价走出画面中间那一半就平滑地把它带回来（ATAS 8.0.15 也加了自动跟价）。

/** 跟随实时时「现在」在画面宽度的几成处。 */
export const NOW_AT = 0.85
export const DEFAULT_SPAN = 120_000
export const DEFAULT_PX_PER_LEVEL = 40
export const MIN_SPAN = 5_000
export const MAX_SPAN = 60 * 60_000
export const MIN_PX_PER_LEVEL = 2
export const MAX_PX_PER_LEVEL = 200
/** 横向拖多少像素才算拖时间。 */
export const DRAG_THRESHOLD = 4
/** 价格跟随：中间价离开画面中间这一比例的带子才挪。 */
export const FOLLOW_BAND = 0.5
/** 价格跟随的平滑时间常数（毫秒）。 */
export const FOLLOW_TAU = 150

/** 滚轮的缩放倍数：deltaY 按像素，一格约 100，三格约 1.15 倍（ATAS Web 实测）。 */
export const wheelFactor = (deltaY: number) => 1.15 ** (deltaY / 300)

export type Viewport = {
  /** 画面宽度对应多少毫秒。 */
  span: number
  /** 不跟随时画面右边缘的时间。 */
  right: number
  following: boolean
  pxPerLevel: number
  /** 画面竖直中间是哪一档（可以是小数）；还没数据是 null。 */
  center: number | null
  priceFollow: boolean
}

export type VisibleWindow = { left: number; right: number; bottom: number; top: number }

export const initialViewport = (): Viewport => ({
  span: DEFAULT_SPAN,
  right: 0,
  following: true,
  pxPerLevel: DEFAULT_PX_PER_LEVEL,
  center: null,
  priceFollow: true,
})

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** 画面右边缘此刻是哪个时间。 */
export const rightEdge = (view: Viewport, now: number) => (view.following ? now + view.span * (1 - NOW_AT) : view.right)

/** 这一帧看哪一段：时间 [left, right]，档 [bottom, top]（第 L 档占 [L − 0.5, L + 0.5)）。 */
export function visibleWindow(view: Viewport, now: number, height: number): VisibleWindow {
  const right = rightEdge(view, now)
  const half = height / view.pxPerLevel / 2
  const center = view.center ?? 0
  return { left: right - view.span, right, bottom: center - half, top: center + half }
}

/** 热力区滚轮：缩放时间。跟随实时时以「现在」为锚；离开实时后以光标为锚。 */
export function zoomTime(view: Viewport, deltaY: number, x: number, now: number, width: number): Viewport {
  const span = clamp(view.span * wheelFactor(deltaY), MIN_SPAN, MAX_SPAN)
  if (view.following || width <= 0) return { ...view, span }
  const right = rightEdge(view, now)
  const at = clamp(x / width, 0, 1)
  const anchor = right - view.span * (1 - at)
  return { ...view, span, right: anchor + span * (1 - at) }
}

/**
 * Shift+滚轮：平移时间（照 ATAS 8.0.15 的 Mouse scrolling）。往下滚看更新的、往上滚看更早的，每个像素的位移挪一个像素；
 * 滚回到「现在」的位置就重新跟随实时。
 */
export function scrollTime(view: Viewport, deltaY: number, now: number, width: number): Viewport {
  const next = panTime(view, -deltaY, now, width)
  return next.right >= now + next.span * (1 - NOW_AT) ? goLive(next) : next
}

/** 价格轴上滚轮：缩放价格（每档像素），中间那一档不动。往下滚每档变矮（ATAS Web 实测）。 */
export function zoomPrice(view: Viewport, deltaY: number): Viewport {
  return { ...view, pxPerLevel: clamp(view.pxPerLevel / wheelFactor(deltaY), MIN_PX_PER_LEVEL, MAX_PX_PER_LEVEL) }
}

/** 拖价格轴：往上拖每档变高，往下拖变矮。 */
export function stretchPrice(view: Viewport, dy: number): Viewport {
  return { ...view, pxPerLevel: clamp(view.pxPerLevel * 1.01 ** -dy, MIN_PX_PER_LEVEL, MAX_PX_PER_LEVEL) }
}

/** 横向拖动：时间跟着手走，退出跟随。往右拖看更早的。 */
export function panTime(view: Viewport, dx: number, now: number, width: number): Viewport {
  if (width <= 0) return view
  return { ...view, following: false, right: rightEdge(view, now) - (dx / width) * view.span }
}

/** 竖直拖动：价格跟着手走，关掉价格跟随。往下拖看更高的价。 */
export function panPrice(view: Viewport, dy: number): Viewport {
  if (view.center === null) return view
  return { ...view, center: view.center + dy / view.pxPerLevel, priceFollow: false }
}

/** 回到实时：时间跟随、价格跟随都打开；缩放不动，价格不硬拉回中间。 */
export const goLive = (view: Viewport): Viewport => ({ ...view, following: true, priceFollow: true })

/**
 * 价格跟随：中间价（档）走出中间那一半时，往它那边平滑地挪（时间常数 FOLLOW_TAU）；dt 是离上一帧多少毫秒。
 * 还没定中间时直接对准中间价。返回新的视图，没动时返回原来那个。
 */
export function followPrice(view: Viewport, mid: number, height: number, dt: number): Viewport {
  if (view.center === null) return { ...view, center: mid }
  if (!view.following || !view.priceFollow) return view
  const levels = height / view.pxPerLevel
  if (Math.abs(mid - view.center) <= (levels * FOLLOW_BAND) / 2) return view
  const step = 1 - Math.exp(-Math.max(0, dt) / FOLLOW_TAU)
  return { ...view, center: view.center + (mid - view.center) * step }
}
