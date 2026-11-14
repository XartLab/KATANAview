// SPDX-License-Identifier: AGPL-3.0-only
import { drawMain } from '../../src/render/main-layer'
import type { Frame } from '../../src/render/frame'

// 对照臂：现在的画法。不经图表，直接调 drawMain 画一块可见的 Canvas2D 画布（带画完的柱的位图缓存，引擎里就是这样）；
// 跟 bench/footprint 的门槛场景同一套 Frame。
export function createCanvas2dRenderer(host: HTMLElement, frame: Frame) {
  const { dpr, width, height } = frame.layout
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  host.append(canvas)
  const ctx = canvas.getContext('2d')!
  return {
    canvas,
    draw: () => drawMain(ctx, frame),
    dispose: () => canvas.remove(),
  }
}
