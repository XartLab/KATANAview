import type { Datafeed } from '@katanaview/chart'

// 画图 Worker 的消息与接口（图表包决策记录 0006 第二轮）。照 Perspective 的 viewer-charts：画布整块交给 Worker
// （transferControlToOffscreen），数据也在 Worker 里收，主线程只留 DOM（工具条、列头、菜单）与输入转发。
// 这里只有消息形状与「画家」的接口，不认识具体面板：每种面板自己定义它的 view（画法参数）与 status（回报给主线程的状态）。

/** 画布的 CSS 尺寸与设备像素比。 */
export type PaintSize = { width: number; height: number; ratio: number }

/** 共用 GPU 舞台上的一块：CSS 像素，原点在舞台左上（决策记录 0006：整个工作区一块 GPU 画布）。 */
export type PaintRegion = { x: number; y: number; width: number; height: number }

/** 指针的位置：CSS 像素，原点在这块画布的左上。 */
export type PaintPoint = { x: number; y: number }

/**
 * 主线程转给画家的输入：滚轮（按像素，带指针位置）、指针（按下、移动、松开、离开）、双击，与具名命令（例：DOM 的「回到中间」）。
 */
export type PaintInput =
  | ({ type: 'wheel'; deltaY: number } & Partial<PaintPoint>)
  | ({ type: 'pointer'; phase: 'down' | 'move' | 'up' | 'leave' } & PaintPoint)
  | ({ type: 'dblclick' } & PaintPoint)
  | { type: 'command'; name: string }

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
  /** 用共用 GPU 舞台的面板（热力图）：这块画布在舞台上的位置；还没量到是 null。 */
  region?: PaintRegion | null
}

export type ToPaint =
  | ({ type: 'mount' } & PaintMount)
  | { type: 'view'; id: number; view: unknown }
  | { type: 'resize'; id: number; size: PaintSize }
  | { type: 'visible'; id: number; visible: boolean }
  | { type: 'input'; id: number; input: PaintInput }
  | { type: 'unmount'; id: number }
  | { type: 'region'; id: number; region: PaintRegion | null }
  /** 整个工作区共用的 GPU 画布：换一块新的就把旧的扔掉。 */
  | { type: 'stage'; canvas: OffscreenCanvas; size: PaintSize }
  | { type: 'stage-size'; size: PaintSize }
  /** 开发用的计时：取「标脏到画完」的延迟样本，reset 为 true 时取完清空。 */
  | { type: 'stats'; reset: boolean }

/** 每种面板的延迟样本（毫秒）。 */
export type PaintSamples = Record<string, number[]>

export type FromPaint =
  | { type: 'status'; id: number; status: unknown }
  | { type: 'error'; id: number; message: string }
  | { type: 'stats'; samples: PaintSamples }

/**
 * 共用 GPU 舞台（画图 Worker 里由 @katanaview/chart/gpu 的 GpuStage 实现）。层的类型这里不引：这个文件主线程也用，
 * 主线程的包里不带 three.js。舞台在每帧末尾、所有画家画完之后才画，层的画面与它的位置在同一帧里对得上。
 */
export type PaintGpu = {
  add(layer: unknown): void
  remove(layer: unknown): void
  place(layer: unknown, rect: PaintRegion | null): void
  setVisible(layer: unknown, visible: boolean): void
  /** 层的画面变了：这一帧末尾重画舞台。 */
  invalidate(): void
  /** 舞台建不起来（浏览器给不了 WebGL2）时的原因；好的时候是 null。 */
  error(): string | null
}

/** 画家拿到的东西：画布、数据源、要重画时喊一声、往主线程回报状态，以及共用 GPU 舞台。 */
export type PainterEnv = {
  canvas: OffscreenCanvas
  feed: Datafeed
  symbol: string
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
  /** 用 GPU 舞台的画家：这块画布在舞台上的位置。 */
  region?(region: PaintRegion | null): void
  /** 看得见与否变了（被遮住、在别的标签页、面板最大化时别的面板）。 */
  visible?(visible: boolean): void
  draw(): void
  dispose(): void
}

export type PainterFactory = (env: PainterEnv, view: unknown, size: PaintSize) => Painter

/** 主线程与 OffscreenCanvas 都能用的 2D 上下文（画法函数只用两者共有的部分）。 */
export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
