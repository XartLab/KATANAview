import type { Datafeed } from '@katanaview/chart'
import type { PaintScheduler } from './paint-scheduler'
import type { FromPaint, PaintGpu, PaintRegion, PaintSize, Painter, PainterFactory, ToPaint } from './paint-protocol'

// 画图 Worker 里的宿主：收主线程的消息，按面板种类建画家，把画布、数据源、标脏与回报交给它，把画交给调度器。
// 不认识具体面板：种类到画家的对应表由 Worker 入口传进来。
// 共用 GPU 舞台也在这里管（决策记录 0006）：画家把自己的层交给 env.gpu，舞台换了（主线程换了一块画布）层照样在；
// 舞台在调度器每帧末尾画（frameEnd）。

/** Worker 入口建的舞台：@katanaview/chart/gpu 的 GpuStage 满足它，测试用假的。 */
export type PaintStage = Omit<PaintGpu, 'error'> & { resize(size: PaintSize): void; frame(): boolean; dispose(): void }

export type PaintHostOptions = {
  painters: Readonly<Record<string, PainterFactory>>
  /** 按数据源 id 取数据源；没有返回 null。 */
  feed: (source: string) => Datafeed | null
  scheduler: PaintScheduler
  post: (message: FromPaint) => void
  /** 建共用 GPU 舞台；渲染器初始化好了调 onReady，建不起来调 onError。 */
  stage: (canvas: OffscreenCanvas, size: PaintSize, onReady: () => void, onError: (error: unknown) => void) => PaintStage
  /** 时钟（毫秒），给舞台计时用。 */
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

export function createPaintHost({ painters, feed, scheduler, post, stage: createStage, now }: PaintHostOptions) {
  const mounted = new Map<number, Mounted>()
  const layers = new Map<unknown, { rect: PaintRegion | null; visible: boolean }>()
  let stage: PaintStage | null = null
  let stageError: string | null = null

  const gpu: PaintGpu = {
    add(layer) {
      layers.set(layer, { rect: null, visible: true })
      stage?.add(layer)
      scheduler.requestFrame()
    },
    remove(layer) {
      layers.delete(layer)
      stage?.remove(layer)
      scheduler.requestFrame()
    },
    place(layer, rect) {
      const entry = layers.get(layer)
      if (!entry) return
      entry.rect = rect
      stage?.place(layer, rect)
      scheduler.requestFrame()
    },
    setVisible(layer, visible) {
      const entry = layers.get(layer)
      if (!entry) return
      entry.visible = visible
      stage?.setVisible(layer, visible)
      scheduler.requestFrame()
    },
    invalidate() {
      stage?.invalidate()
      scheduler.requestFrame()
    },
    error: () => stageError,
  }

  function replaceStage(canvas: OffscreenCanvas, size: PaintSize) {
    stage?.dispose()
    stageError = null
    const next = createStage(canvas, size, () => scheduler.requestFrame(), (error) => {
      if (stage !== next) return
      stageError = error instanceof Error ? error.message : String(error)
      scheduler.invalidateAll()
    })
    stage = next
    for (const [layer, { rect, visible }] of layers) {
      next.add(layer)
      next.place(layer, rect)
      next.setVisible(layer, visible)
    }
    scheduler.requestFrame()
  }

  function handle(message: ToPaint): void {
    switch (message.type) {
      case 'mount': {
        const factory = painters[message.kind]
        const source = feed(message.source)
        if (!factory || !source) {
          post({ type: 'error', id: message.id, message: !factory ? `没有这种面板的画家：${message.kind}` : `没有这个数据源：${message.source}` })
          return
        }
        const { id, canvas } = message
        sizeCanvas(canvas, message.size)
        const painter = factory({
          canvas,
          feed: source,
          symbol: message.symbol,
          invalidate: () => scheduler.invalidate(id),
          report: (status) => post({ type: 'status', id, status }),
          gpu,
        }, message.view, message.size)
        if (message.region !== undefined) painter.region?.(message.region)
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
      case 'region': {
        const item = mounted.get(message.id)
        if (!item) return
        item.painter.region?.(message.region)
        scheduler.invalidate(message.id)
        return
      }
      case 'visible':
        mounted.get(message.id)?.painter.visible?.(message.visible)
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
      case 'stage':
        replaceStage(message.canvas, message.size)
        return
      case 'stage-size':
        stage?.resize(message.size)
        scheduler.requestFrame()
        return
      case 'stats':
        post({ type: 'stats', samples: scheduler.takeSamples(message.reset) })
        return
    }
  }

  return {
    handle,
    /** 每帧末尾（调度器的 after）：画共用 GPU 舞台；画了就记一个耗时样本（开发用的 stats 里叫 stage）。 */
    frameEnd() {
      const begin = now()
      if (stage?.frame()) scheduler.record('stage', now() - begin)
    },
    invalidateAll: () => scheduler.invalidateAll(),
    size: () => mounted.size,
  }
}
