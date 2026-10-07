import type { Datafeed } from '@katanaview/chart'

// 画图 Worker 的消息与接口（图表包决策记录 0006 第二轮）。照 Perspective 的 viewer-charts：画布整块交给 Worker
// （transferControlToOffscreen），数据也在 Worker 里收，主线程只留 DOM（工具条、列头、菜单）与输入转发。
// 这里只有消息形状与「画家」的接口，不认识具体面板：每种面板自己定义它的 view（画法参数）与 status（回报给主线程的状态）。

/** 画布的 CSS 尺寸与设备像素比。 */
export type PaintSize = { width: number; height: number; ratio: number }

/** 主线程转给画家的输入：滚轮（按像素）与具名命令（例：DOM 的「回到中间」）。 */
export type PaintInput = { type: 'wheel'; deltaY: number } | { type: 'command'; name: string }

export type PaintMount = {
  id: number
  /** 面板种类，对应 Worker 里登记的画家（例：'dom'、'tape'）。 */
  kind: string
  canvas: OffscreenCanvas
  /** 数据源 id（connections/sources.ts）；Worker 按它在自己的线程里建数据源。 */
  source: string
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
  | { type: 'error'; id: number; message: string }
  | { type: 'stats'; samples: PaintSamples }

/** 画家拿到的东西：画布、数据源、要重画时喊一声、往主线程回报状态。 */
export type PainterEnv = {
  canvas: OffscreenCanvas
  feed: Datafeed
  symbol: string
  /** 标脏：调度器在下一帧画它（可见时）。 */
  invalidate(): void
  report(status: unknown): void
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
