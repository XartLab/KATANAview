// SPDX-License-Identifier: AGPL-3.0-only
import { drawMain } from '../../src/render/main-layer'
import { HEIGHT, WIDTH, frameFor, type Scenario } from '../footprint/frame'

// 足迹主层的消融：不经图表，直接调 drawMain 画足迹（门槛场景同 bench/footprint：count 根全在一屏、每根 rows 行），
// 开关的是引擎里没有开关的两样：位图缓存（FootprintCache，frame.footprints 给不给）与格内文字（textWidth 强制写字或永不写）。
// 只用在基准里，不碰产品默认值。画在一块 WIDTH×HEIGHT 的可见 Canvas2D 画布上，跟别的图型一样走 rAF，量得到提交与合成。

export type FootprintDrawOptions = { rows: number; text: boolean; cache: boolean }

export function setupFootprintDraw(host: HTMLElement, count: number, options: FootprintDrawOptions) {
  const dpr = window.devicePixelRatio || 1
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(WIDTH * dpr)
  canvas.height = Math.round(HEIGHT * dpr)
  canvas.style.width = `${WIDTH}px`
  canvas.style.height = `${HEIGHT}px`
  host.append(canvas)
  const ctx = canvas.getContext('2d')!
  const scenario: Scenario = {
    name: 'fp',
    bars: count,
    rows: options.rows,
    spacing: 0,
    text: options.text,
    cache: options.cache,
  }
  const base = frameFor(scenario, dpr)
  const bars = base.bars.slice()
  const frame = { ...base, bars }
  const draw = () => drawMain(ctx, frame)
  let flip = 0
  return {
    show: () => draw(),
    step: {
      // 平移：半根来回（同 bench/footprint 的门槛场景），缓存开着时只贴图
      pan() {
        frame.time.scrollBars(flip++ % 2 ? 0.5 : -0.5)
        draw()
      },
      // 每帧缩放价格轴：缓存每帧失效，等于每帧现画
      zoom() {
        frame.price.stretch(flip++ % 2 ? 1.01 : 1 / 1.01)
        draw()
      },
      // 实时：最后一根每帧换一个新对象（缓存只重画这一根）
      live() {
        const last = frame.bars.length - 1
        const bar = frame.bars[last]
        frame.bars[last] = { ...bar, close: bar.close + (flip++ % 2 ? 0.01 : -0.01) }
        draw()
      },
    },
    dispose: () => canvas.remove(),
  }
}
