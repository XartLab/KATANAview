// SPDX-License-Identifier: AGPL-3.0-only
import type { PaintSize } from './paint-protocol'

// 交给 Worker 的画布尺寸按设备像素对齐（跟图表包 view/surface.ts 一样，照 lightweight-charts 的 device-pixel-content-box）：
// 浏览器报这块画布正好占多少个物理像素，Worker 就开多大的位图，不被浏览器拉伸重采样。175%、125% 这类非整数缩放下，
// 按「CSS 尺寸 × 缩放」取整常差一个像素，整块画布被缩放一点，文字和 1px 线发糊；拖分隔条时宽度每帧都变，糊一下清一下就是闪。

type Box = { width: number; height: number }

/** css：画布的 CSS 尺寸；device：ResizeObserver 报的物理像素（不支持时没有，按 CSS × 缩放取整）。 */
export function paintSize(css: Box, ratio: number, device?: Box): PaintSize {
  // 浏览器报的物理像素只用来修正取整误差；跟「CSS 尺寸 × 缩放」差得多（比如模拟缩放时它按 1 倍报）就不信它。
  const fit = (reported: number | undefined, size: number) =>
    reported !== undefined && Math.abs(reported - size * ratio) <= 2 ? reported : Math.round(size * ratio)
  return { width: fit(device?.width, css.width) / ratio, height: fit(device?.height, css.height) / ratio, ratio }
}
