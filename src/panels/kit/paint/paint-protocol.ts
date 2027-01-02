// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart'
import type { BookVenue } from '../market/aggregate-book'
import type { WorkerErrorMessage } from '../../../logging/worker-errors'
import type { PackageMessage } from '../../../i18n/translate-message'

// 画图 Worker 的消息与接口（图表包决策记录 0006 第二轮）。照 Perspective 的 viewer-charts：画布整块交给 Worker
// （transferControlToOffscreen），数据也在 Worker 里收，主线程只留 DOM（工具条、列头、菜单）与输入转发。
// 这里只有消息形状与「画家」的接口，不认识具体面板：每种面板自己定义它的 view（画法参数）与 status（回报给主线程的状态）。

/** 画布的 CSS 尺寸与设备像素比。 */
export type PaintSize = { width: number; height: number; ratio: number }

/** 指针的位置：CSS 像素，原点在这块画布的左上。 */
export type PaintPoint = { x: number; y: number }

/**
 * 主线程转给画家的输入：滚轮（按像素，带指针位置）、指针（按下、移动、松开、离开；按下时带 button: 'secondary' 是右键）、双击，
 * 与具名命令（例：DOM 的「回到中间」）。
 */
export type PaintInput =
  | ({
      type: 'wheel'
      deltaY: number
      /** 按着 Shift（浏览器会把 Shift+滚轮的竖向位移改报成横向，deltaY 可能是 0）。 */ shift?: boolean
    } & Partial<PaintPoint>)
  | ({
      type: 'pointer'
      phase: 'down' | 'move' | 'up' | 'leave'
      /** 按下的是右键（面板开了 secondary）或中键（面板开了 middle）；左键不带。 */
      button?: 'secondary' | 'middle'
      /** 按下时按着 Ctrl（Mac 上是 Cmd）。 */
      ctrl?: boolean
    } & PaintPoint)
  | ({ type: 'dblclick' } & PaintPoint)
  | { type: 'command'; name: string }
  | { type: 'hoverPrice'; price: number | null }

export type PaintMount = {
  id: number
  /** 面板种类，对应 Worker 里登记的画家（例：'dom'、'tape'）。 */
  kind: string
  canvas: OffscreenCanvas
  /** 数据源 id（connections/sources.ts）；Worker 按它在自己的线程里建数据源。 */
  source: string
  bookVenues?: readonly BookVenue[]
  symbol: string
  size: PaintSize
  view: unknown
}

export type ToPaint =
  | ({ type: 'mount' } & PaintMount)
  | { type: 'view'; id: number; view: unknown }
  | { type: 'resize'; id: number; size: PaintSize }
  | { type: 'visible'; id: number; visible: boolean }
  | { type: 'input'; id: number; input: PaintInput }
  | { type: 'unmount'; id: number }
  /** 开发用的计时：取「标脏到画完」的延迟样本，reset 为 true 时取完清空。 */
  | { type: 'stats'; reset: boolean }

/** 每种面板的延迟样本（毫秒）。 */
export type PaintSamples = Record<string, number[]>

export type FromPaint =
  | { type: 'status'; id: number; status: unknown }
  | { type: 'error'; id: number; message: PackageMessage }
  | { type: 'stats'; samples: PaintSamples }
  /** Worker 里没人接住的异常（#748），主线程记进日志，见 logging/global.ts。 */
  | WorkerErrorMessage

/**
 * Worker 里唯一的 GPU 上下文（@katanaview/chart/gpu 的 GpuStage，决策记录 0006）：画家画一层，舞台画完马上拷进画家
 * 自己的画布，层的画面跟文字层在同一块画布里。层的类型这里不引：这个文件主线程也用，主线程的包里不带 three.js。
 */
export type PaintGpu = {
  /** 画一层，拷进 target 左上角 width × height（CSS 像素，像素比 ratio）；GPU 还没好或用不了时返回 false。 */
  draw(layer: unknown, target: Context2D, width: number, height: number, ratio: number): boolean
  /** 零拷贝直出（舞台支持直出画布时跳过 2D drawImage 拷贝）；不支持或未就绪时返回 false。 */
  drawDirect?(layer: unknown, width: number, height: number, ratio: number): boolean
  /** 返回底层 WebGPU 共享设备（未初始化或 WebGL2 后端时返回 null）。 */
  sharedDevice?(): unknown
  /** GPU 用不了（浏览器给不了 WebGL2）时的原因；好的时候是 null。 */
  error(): string | null
}

/** 画家拿到的东西：画布、数据源与它的时钟、要重画时喊一声、往主线程回报状态，以及 Worker 里的 GPU。 */
export type PainterEnv = {
  canvas: OffscreenCanvas
  feed: Datafeed
  symbol: string
  /** 数据的时钟（毫秒 epoch）：画家按它算「现在」（不直接读墙上时间），市场回放时是回放的时刻。 */
  now(): number
  /** 标脏：调度器在下一帧画它（可见时）。 */
  invalidate(): void
  report(status: unknown): void
  gpu: PaintGpu
}

/** Worker 里的一个面板：订数据、记状态、按调度器的节奏画。 */
export type Painter = {
  view(view: unknown): void
  /** 画布的位图尺寸已由宿主按 size 设好；画家记下 CSS 尺寸与像素比。 */
  resize(size: PaintSize): void
  input(input: PaintInput): void
  draw(): void
  dispose(): void
}

export type PainterFactory = (env: PainterEnv, view: unknown, size: PaintSize) => Painter

/** 主线程与 OffscreenCanvas 都能用的 2D 上下文（画法函数只用两者共有的部分）。 */
export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
