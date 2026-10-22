// SPDX-License-Identifier: AGPL-3.0-only
import type { Rect } from './workload'

// 主线程与画图 Worker 之间的消息。结构照 Perspective viewer-charts 的做法（2026-10-07 读自其源码）：
// 画布交给 Worker（direct：transferControlToOffscreen；pool：Worker 自己的几块 OffscreenCanvas，每帧把位图传回来）。

/**
 * shared：一块盖住整个舞台的画布交给 Worker，viewport + scissor 分块画（0006 现在的架子，挪进 Worker）。
 * pool：Worker 里 POOL_SIZE 个共享上下文轮流画，每帧位图传回主线程，贴到各面板自己的画布（Perspective 默认的 blit）。
 * ladder：DOM 梯子 + 磁带的 Canvas2D 负载，每个面板一块画布交给 Worker。
 */
export type WorkerMode = 'shared' | 'pool' | 'ladder'

/** Perspective viewer-charts 的默认上下文池大小（config.ts 的 RENDER_CONTEXT_POOL_SIZE）。 */
export const POOL_SIZE = 4

export type ToWorker =
  | {
      type: 'setup'
      mode: WorkerMode
      rects: Rect[]
      stage: { width: number; height: number }
      dpr: number
      canvases: OffscreenCanvas[]
      still: boolean
    }
  /** 一个「输入」（模拟鼠标事件，随时到）：带墙钟时间，量从它到达到用上它的那一帧画完隔了多久。 */
  | { type: 'input'; at: number }
  | { type: 'measure' }
  | { type: 'collect' }
  | { type: 'dispose' }

export type Samples = { cpu: number[]; frames: number[]; latency: number[] }

export type FromWorker =
  | { type: 'ready'; backend: string }
  | { type: 'error'; message: string }
  /** pool 模式每帧一条：各面板的位图，和这一帧用上的输入的时间。 */
  | { type: 'frame'; bitmaps: ImageBitmap[]; inputs: number[] }
  | { type: 'stats'; samples: Samples }
  | { type: 'disposed' }

/** 墙钟时间（毫秒）。主线程与 Worker 的 performance.now() 起点不同，跨线程比时间用它。 */
export const wallClock = () => performance.timeOrigin + performance.now()
