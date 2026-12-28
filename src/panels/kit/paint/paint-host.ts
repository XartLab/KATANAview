// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart'
import { aggregateBook } from '../market/aggregate-book'
import type { PaintScheduler } from './paint-scheduler'
import type { Context2D, FromPaint, PaintGpu, PaintSize, Painter, PainterFactory, ToPaint } from './paint-protocol'

// 画图 Worker 里的宿主：收主线程的消息，按面板种类建画家，把画布、数据源、标脏与回报交给它，把画交给调度器。
// 不认识具体面板：种类到画家的对应表由 Worker 入口传进来。
// Worker 里唯一的 GPU 上下文也在这里管（决策记录 0006）：第一次有画家要画 GPU 层时才建，建好了把所有面板重画一遍。

/** Worker 入口建的 GPU 舞台：@katanaview/chart/gpu 的 GpuStage 满足它，测试用假的。 */
export type PaintStage = {
  draw(layer: unknown, target: Context2D, width: number, height: number, ratio: number): boolean
  drawDirect?(layer: unknown, width: number, height: number, ratio: number): boolean
  isDirectPresentation?(): boolean
  getSharedDevice?(): unknown
}

/** 画家用的数据源：行情与数据的时钟。 */
export type PaintSource = { feed: Datafeed; now(): number }

export type PaintHostOptions = {
  painters: Readonly<Record<string, PainterFactory>>
  /** 按数据源 id 取数据源；没有返回 null。 */
  source: (id: string) => PaintSource | null
  scheduler: PaintScheduler
  post: (message: FromPaint) => void
  /** 建 GPU 舞台；渲染器初始化好了调 onReady，建不起来调 onError。 */
  stage: (onReady: () => void, onError: (error: unknown) => void) => PaintStage
  /** 时钟（毫秒），给 GPU 计时用。 */
  now: () => number
}

/** sized：位图尺寸要改成的样子；在画之前那一刻才改（改位图尺寸会清空画布，跟重画放在同一帧里，不出空白帧）。 */
type Mounted = { painter: Painter; canvas: OffscreenCanvas; sized: PaintSize | null }

/** 按 CSS 尺寸与像素比设位图尺寸。 */
function sizeCanvas(canvas: OffscreenCanvas, size: PaintSize) {
  const width = Math.max(1, Math.round(size.width * size.ratio))
  const height = Math.max(1, Math.round(size.height * size.ratio))
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
}

export function createPaintHost({
  painters,
  source: sourceOf,
  scheduler,
  post,
  stage: createStage,
  now,
}: PaintHostOptions) {
  const mounted = new Map<number, Mounted>()
  let stage: PaintStage | null = null
  let stageError: string | null = null

  function ensureStage(): PaintStage | null {
    if (stageError !== null) return null
    stage ??= createStage(
      () => scheduler.invalidateAll(),
      (error) => {
        stageError = error instanceof Error ? error.message : String(error)
        scheduler.invalidateAll()
      },
    )
    return stage
  }

  function tryDrawDirect(active: PaintStage, layer: unknown, width: number, height: number, ratio: number): boolean {
    if (typeof active.drawDirect !== 'function') return false
    if (active.isDirectPresentation && !active.isDirectPresentation()) return false
    return active.drawDirect(layer, width, height, ratio)
  }

  const gpu: PaintGpu = {
    draw(layer, target, width, height, ratio) {
      const active = ensureStage()
      if (!active) return false
      const begin = now()
      const drawn =
        tryDrawDirect(active, layer, width, height, ratio) || active.draw(layer, target, width, height, ratio)
      // 开发用的 stats 里叫 gpu：一层画完加拷贝花了多久。
      if (drawn) scheduler.record('gpu', now() - begin)
      return drawn
    },
    drawDirect(layer, width, height, ratio) {
      const active = ensureStage()
      if (!active) return false
      const begin = now()
      const drawn = tryDrawDirect(active, layer, width, height, ratio)
      if (drawn) scheduler.record('gpu', now() - begin)
      return drawn
    },
    sharedDevice: () => stage?.getSharedDevice?.() ?? null,
    error: () => stageError,
  }

  function handle(message: ToPaint): void {
    switch (message.type) {
      case 'mount': {
        const factory = painters[message.kind]
        const source = sourceOf(message.source)
        const feed = message.bookVenues
          ? aggregateBook(message.bookVenues, (id) => sourceOf(id)?.feed ?? null)
          : source?.feed
        if (!factory || !source || !feed) {
          post({
            type: 'error',
            id: message.id,
            message: !factory
              ? /*i18n*/ {
                  id: 'paint.noPainter',
                  message: '没有这种面板的画家：{kind}',
                  values: { kind: message.kind },
                }
              : /*i18n*/ {
                  id: 'paint.noSource',
                  message: '没有这个数据源：{source}',
                  values: { source: message.source },
                },
          })
          return
        }
        const { id, canvas } = message
        sizeCanvas(canvas, message.size)
        const painter = factory(
          {
            canvas,
            feed,
            now: source.now,
            symbol: message.symbol,
            invalidate: () => scheduler.invalidate(id),
            report: (status) => post({ type: 'status', id, status }),
            gpu,
          },
          message.view,
          message.size,
        )
        const item: Mounted = { painter, canvas, sized: null }
        mounted.set(id, item)
        scheduler.add(id, message.kind, () => {
          if (item.sized) {
            sizeCanvas(item.canvas, item.sized)
            item.sized = null
          }
          painter.draw()
        })
        return
      }
      case 'view': {
        const item = mounted.get(message.id)
        if (!item) return
        item.painter.view(message.view)
        scheduler.invalidate(message.id)
        return
      }
      case 'resize': {
        const item = mounted.get(message.id)
        if (!item) return
        item.sized = message.size
        item.painter.resize(message.size)
        scheduler.invalidate(message.id)
        return
      }
      case 'visible':
        scheduler.setVisible(message.id, message.visible)
        return
      case 'input':
        mounted.get(message.id)?.painter.input(message.input)
        return
      case 'unmount': {
        const item = mounted.get(message.id)
        if (!item) return
        scheduler.remove(message.id)
        item.painter.dispose()
        mounted.delete(message.id)
        return
      }
      case 'stats':
        post({ type: 'stats', samples: scheduler.takeSamples(message.reset) })
        return
    }
  }

  return { handle, invalidateAll: () => scheduler.invalidateAll(), size: () => mounted.size }
}
